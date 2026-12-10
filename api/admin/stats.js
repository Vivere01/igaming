const { pool, initDB } = require('../../lib/db');
const { exigirAdmin } = require('../../lib/admin');
const { carregarTeto, salvarConfig, normalizar, TETO_MINIMO } = require('../../lib/config');
const { enviarEventosPendentes } = require('../../lib/tiktok');
const { enviarEventosMetaPendentes } = require('../../lib/meta');

// ============================================================
// UMA função para três rotas (o plano Hobby permite 12):
//   /api/admin/stats   → números do dashboard (+ ?secao=depositos)
//   /api/admin/config  → leitura/gravação do teto de multiplicador
//   /api/admin/tiktok  → reenvia eventos de compra pendentes ao TikTok
// ============================================================
function ehRotaConfig(req) {
  if (req.query && req.query.rota === 'config') return true;
  const url = String(req.url || req.originalUrl || '');
  return url.indexOf('/api/admin/config') !== -1;
}

function ehRotaTikTok(req) {
  if (req.query && req.query.rota === 'tiktok') return true;
  const url = String(req.url || req.originalUrl || '');
  return url.indexOf('/api/admin/tiktok') !== -1;
}

module.exports = async (req, res) => {
  const auth = await exigirAdmin(req);
  if (!auth) return res.status(403).json({ erro: 'Acesso restrito a administradores' });

  await initDB();

  if (ehRotaTikTok(req)) {
    if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });
    const limite = req.body && req.body.limite !== undefined ? req.body.limite : 50;
    const [tiktok, meta] = await Promise.all([
      enviarEventosPendentes(limite),
      enviarEventosMetaPendentes(limite)
    ]);
    return res.json({ ok: true, tiktok, meta });
  }

  if (ehRotaConfig(req)) {
    if (req.method === 'GET') return lerConfig(req, res);
    if (req.method === 'PUT') return gravarConfig(req, res);
    return res.status(405).json({ erro: 'Método não permitido' });
  }

  // Aba "Depósitos" do painel: lista o histórico completo (com filtro por
  // e-mail) sem precisar de uma função serverless nova.
  if (req.method === 'GET' && req.query && req.query.secao === 'depositos') {
    return listarDepositos(req, res);
  }

  return stats(req, res);
};

// ---------------- DEPÓSITOS ----------------
async function listarDepositos(req, res) {
  const q = String(req.query.q || '').trim();
  const userIdBruto = String(req.query.userId || '').trim();
  const userId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userIdBruto)
    ? userIdBruto : null;

  const r = await pool.query(
    `SELECT d.id, d.user_id, d.session_id, d.valor_centavos, d.pts, d.status,
            d.created_at, u.email
       FROM depositos d
       JOIN usuarios u ON u.id = d.user_id
      WHERE ($1::text = '' OR u.email ILIKE '%' || $1::text || '%')
        AND ($2::uuid IS NULL OR d.user_id = $2::uuid)
      ORDER BY d.created_at DESC
      LIMIT 500`,
    [q, userId]
  );

  const tot = await pool.query(
    `SELECT COUNT(*)::int AS total,
            COALESCE(SUM(valor_centavos) FILTER (WHERE status = 'pago'), 0)::int AS pagos_centavos,
            COALESCE(SUM(valor_centavos), 0)::int AS todos_centavos
       FROM depositos`
  );

  res.json({
    depositos: r.rows,
    ...tot.rows[0]
  });
}

// ---------------- PROBABILIDADES ----------------
async function lerConfig(req, res) {
  const { teto, caixa, config } = await carregarTeto();

  res.json({
    config,
    caixaReais: caixa,
    tetoAtivo: teto,
    tetoMinimo: TETO_MINIMO
  });
}

async function gravarConfig(req, res) {
  const bruto = req.body && req.body.config;
  if (!bruto || typeof bruto !== 'object') {
    return res.status(400).json({ erro: 'Configuração ausente' });
  }

  // Validação explícita: um teto malformado afetaria TODAS as rodadas.
  const tetoPadrao = Number(bruto.tetoPadrao);
  if (tetoPadrao !== 0 && (!Number.isFinite(tetoPadrao) || tetoPadrao < TETO_MINIMO || tetoPadrao > 50)) {
    return res.status(400).json({
      erro: `Teto padrão inválido. Use 0 (sem limite) ou um valor entre ${TETO_MINIMO} e 50.`
    });
  }

  const regras = Array.isArray(bruto.regras) ? bruto.regras : [];
  if (regras.length > 50) {
    return res.status(400).json({ erro: 'Máximo de 50 regras' });
  }
  for (const r of regras) {
    const teto = Number(r.teto);
    const caixa = Number(r.caixaMinimoReais);
    if (!Number.isFinite(teto) || teto < TETO_MINIMO || teto > 50) {
      return res.status(400).json({ erro: `Regra com teto inválido (${r.teto}).` });
    }
    if (!Number.isFinite(caixa) || caixa < 0) {
      return res.status(400).json({ erro: `Regra com caixa inválido (${r.caixaMinimoReais}).` });
    }
  }

  try {
    const salvo = await salvarConfig(bruto);
    const { teto, caixa } = await carregarTeto();

    res.json({
      ok: true,
      config: salvo,
      caixaReais: caixa,
      tetoAtivo: teto
    });
  } catch (e) {
    console.error('salvar config:', e.message);
    res.status(500).json({ erro: 'Não foi possível salvar a configuração' });
  }
}

// ---------------- DASHBOARD ----------------
async function stats(req, res) {
  // Total de usuários
  const users = await pool.query('SELECT COUNT(*) as total FROM usuarios');

  // Volume total apostado
  const volume = await pool.query('SELECT COALESCE(SUM(valor),0) as total FROM rodadas');

  // Total pago aos jogadores
  const pago = await pool.query('SELECT COALESCE(SUM(pagamento),0) as total FROM rodadas WHERE pagamento IS NOT NULL');

  // Lucro da casa (apostado - pago)
  const apostado = parseFloat(volume.rows[0].total);
  const totalPago = parseFloat(pago.rows[0].total);
  const lucro = apostado - totalPago;

  // RTP real
  const rtp = apostado > 0 ? ((totalPago / apostado) * 100).toFixed(2) : '0.00';

  // Últimas apostas
  const ultimas = await pool.query(`
    SELECT r.*, u.email
    FROM rodadas r
    JOIN usuarios u ON r.user_id = u.id
    ORDER BY r.created_at DESC
    LIMIT 20
  `);

  // Usuários recentes
  const usuarios = await pool.query(`
    SELECT id, email, saldo_pts, created_at
    FROM usuarios
    ORDER BY created_at DESC
    LIMIT 20
  `);

  res.json({
    totalUsuarios: parseInt(users.rows[0].total),
    volumeApostado: apostado,
    totalPago,
    lucro,
    rtp: parseFloat(rtp),
    ultimasApostas: ultimas.rows,
    usuarios: usuarios.rows
  });
}
