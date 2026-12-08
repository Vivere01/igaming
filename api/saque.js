const { pool, initDB } = require('../lib/db');
const { verificarToken } = require('../lib/auth');
const { exigirAdmin } = require('../lib/admin');

// Conversão: R$ 1,00 = 100 pts (mesma do depósito)
const PTS_POR_REAL = 100;
const MINIMO_PTS = 10000;           // R$ 100,00
// O saque NÃO usa a API da Stripe — o admin paga por PIX manualmente.
// Aqui só registramos o pedido e debitamos os pontos de forma atômica.
const MAXIMO_PTS = 1000000;         // R$ 10.000,00 (mesmo teto do depósito)

// ============================================================
// UMA função para as duas rotas (o plano Hobby permite 12):
//   /api/saque         → jogador
//   /api/admin/saque   → administrador
// O vercel.json mapeia as duas rotas para este arquivo; a
// detecção checa tanto o query string quanto o caminho, porque
// o Vercel pode repassar um ou outro dependendo da versão.
// ============================================================
function ehRotaAdmin(req) {
  if (req.query && req.query.painel === 'admin') return true;
  const url = String(req.url || req.originalUrl || '');
  return url.indexOf('/api/admin/') !== -1;
}

module.exports = async (req, res) => {
  if (ehRotaAdmin(req)) return rotaAdmin(req, res);

  if (req.method === 'POST') return criarSaque(req, res);
  if (req.method === 'GET') return listarSaques(req, res);
  res.status(405).json({ erro: 'Método não permitido' });
};

// ---------------- ADMIN: fila de saques ----------------
// O admin paga por PIX fora da plataforma e marca aqui. O débito dos
// pontos já aconteceu no momento do PEDIDO, então ao aprovar nenhum
// saldo é movido — só mudamos o status.
async function rotaAdmin(req, res) {
  const auth = await exigirAdmin(req);
  if (!auth) return res.status(403).json({ erro: 'Acesso restrito a administradores' });

  await initDB();

  if (req.method === 'GET') return listarFila(req, res);
  if (req.method === 'PUT') return processarSaque(req, res, auth);

  res.status(405).json({ erro: 'Método não permitido' });
}

async function listarFila(req, res) {
  const r = await pool.query(`
    SELECT s.id, s.valor_pts, s.valor_centavos, s.chave_pix, s.status,
           s.created_at, s.processed_at, s.processed_by,
           u.email, u.saldo_pts, u.saldo_bonus
      FROM saques s
      JOIN usuarios u ON u.id = s.user_id
     ORDER BY CASE s.status WHEN 'pendente' THEN 0 ELSE 1 END, s.created_at DESC
     LIMIT 200
  `);

  const pendentes = await pool.query(
    `SELECT COUNT(*) AS total FROM saques WHERE status = 'pendente'`
  );

  res.json({
    saques: r.rows,
    pendentes: parseInt(pendentes.rows[0].total, 10)
  });
}

async function processarSaque(req, res, auth) {
  const { id, acao } = req.body;

  if (!id || !['pago', 'rejeitado'].includes(acao)) {
    return res.status(400).json({ erro: 'Parâmetros inválidos (id, acao: pago|rejeitado)' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Transição de status atômica: só processa se ainda estiver pendente.
    // Evita que "aprovar" e "rejeitar" ao mesmo tempo processem duas vezes.
    const upd = await client.query(
      `UPDATE saques
          SET status = $1,
              processed_by = $2,
              processed_at = NOW()
        WHERE id = $3 AND status = 'pendente'
        RETURNING user_id, valor_pts`,
      [acao, auth.email, id]
    );

    if (upd.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Saque já processado ou não encontrado' });
    }

    const { user_id, valor_pts } = upd.rows[0];

    // Rejeição devolve os pontos. O saldo_bonus nunca foi tocado no débito,
    // então o estorno é simples e a conta volta exatamente ao estado anterior.
    if (acao === 'rejeitado') {
      await client.query(
        'UPDATE usuarios SET saldo_pts = saldo_pts + $1 WHERE id = $2',
        [valor_pts, user_id]
      );
    }

    await client.query('COMMIT');

    res.json({
      ok: true,
      acao,
      estorno: acao === 'rejeitado' ? valor_pts : 0
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('processar saque:', e.message);
    res.status(500).json({ erro: 'Falha ao processar o saque' });
  } finally {
    client.release();
  }
}

async function criarSaque(req, res) {
  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();

  const valorPts = Number(req.body.valorPts);
  const chavePix = String(req.body.chavePix || '').trim();

  if (!Number.isInteger(valorPts) || valorPts < MINIMO_PTS) {
    return res.status(400).json({ erro: 'Valor mínimo de saque: R$ 100,00 (10.000 pts)' });
  }
  if (valorPts > MAXIMO_PTS) {
    return res.status(400).json({ erro: 'Valor máximo de saque: R$ 10.000,00' });
  }
  if (valorPts % PTS_POR_REAL !== 0) {
    return res.status(400).json({ erro: 'O valor deve ser múltiplo de 100 pts (equivalente a R$ 1,00)' });
  }
  if (chavePix.length < 5 || chavePix.length > 255 || /[<>"'`\u0000-\u001f\u007f]/.test(chavePix)) {
    return res.status(400).json({ erro: 'Informe uma chave PIX válida' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // ===== DÉBITO ATÔMICO =====
    // Só é possível sacar o que foi DEPOSITADO:
    //   sacável = saldo_pts - saldo_bonus
    // O bônus de cadastro/primeiro depósito nunca vira dinheiro direto. Note que aqui o
    // saldo_bonus NÃO é reduzido — ele continua bloqueado até ser consumido
    // pelas apostas, e os ganhos obtidos com ele sim ficam sacáveis.
    const upd = await client.query(
      `UPDATE usuarios
          SET saldo_pts = saldo_pts - $1
        WHERE id = $2 AND (saldo_pts - saldo_bonus) >= $1
        RETURNING saldo_pts, saldo_bonus`,
      [valorPts, auth.userId]
    );

    if (upd.rows.length === 0) {
      await client.query('ROLLBACK');
      const atual = await client.query(
        'SELECT saldo_pts, saldo_bonus FROM usuarios WHERE id = $1',
        [auth.userId]
      );
      const u = atual.rows[0];
      const sacavel = u ? Math.max(0, u.saldo_pts - u.saldo_bonus) : 0;
      return res.status(400).json({
        erro: `Saldo sacável insuficiente. Você tem ${sacavel} pts disponíveis para saque (mínimo ${MINIMO_PTS}).`
      });
    }

    // ===== GRAVAR PEDIDO =====
    // O índice único parcial `saques(user_id) WHERE status='pendente'`
    // garante apenas 1 pedido aberto por usuário: mesmo que dois requests
    // cheguem ao mesmo tempo, o segundo falha no INSERT.
    const pedido = await client.query(
      `INSERT INTO saques (user_id, valor_pts, valor_centavos, chave_pix, status)
       VALUES ($1, $2, $3, $4, 'pendente')
       RETURNING id, valor_pts, valor_centavos, chave_pix, status, created_at`,
      [auth.userId, valorPts, (valorPts / PTS_POR_REAL) * 100, chavePix]
    );

    await client.query('COMMIT');

    const u = upd.rows[0];
    res.json({
      pedido: pedido.rows[0],
      saldoNovo: u.saldo_pts,
      saldoBonus: u.saldo_bonus,
      aviso: 'Pedido recebido. O pagamento é feito por PIX após aprovação no painel.'
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});

    // 23505 = unique_violation → já existe um saque pendente
    if (e.code === '23505') {
      return res.status(409).json({ erro: 'Você já tem um saque em análise. Aguarde a conclusão.' });
    }

    console.error('criar saque:', e.message);
    res.status(500).json({ erro: 'Não foi possível solicitar o saque' });
  } finally {
    client.release();
  }
}

async function listarSaques(req, res) {
  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();

  const r = await pool.query(
    `SELECT id, valor_pts, valor_centavos, status, created_at, processed_at
       FROM saques
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 20`,
    [auth.userId]
  );

  const u = await pool.query(
    'SELECT saldo_pts, saldo_bonus FROM usuarios WHERE id = $1',
    [auth.userId]
  );

  const saldo = u.rows[0] ? u.rows[0].saldo_pts : 0;
  const bonus = u.rows[0] ? u.rows[0].saldo_bonus : 0;
  const disponivel = Math.max(0, saldo - bonus);

  res.json({
    saques: r.rows,
    saldo,
    saldoBonus: bonus,
    disponivel,
    temPendente: r.rows.some(s => s.status === 'pendente')
  });
}
