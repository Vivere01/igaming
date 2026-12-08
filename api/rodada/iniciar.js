const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { gerarCrashPoint, gerarCrashNovato } = require('../../lib/crash');
const { carregarTeto } = require('../../lib/config');

const BOOSTS_VALIDOS = ['escudo', 'fogo', 'sorte', 'diamante', 'raio'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const { valor, boost } = req.body;

  const aposta = Number(valor);
  if (!Number.isInteger(aposta) || aposta <= 0 || aposta > 10000000) {
    return res.status(400).json({ erro: 'Valor inválido' });
  }

  // Valida boost
  let boostEscolhido = null;
  if (boost) {
    if (!BOOSTS_VALIDOS.includes(boost)) return res.status(400).json({ erro: 'Boost inválido' });
    boostEscolhido = boost;
  }

  // Custo da carta: 10% da aposta (mín 10 pts)
  const boostCusto = boostEscolhido ? Math.max(10, Math.floor(aposta * 0.1)) : 0;
  const custoTotal = aposta + boostCusto;

  // ===== DÉBITO + RODADA EM UMA TRANSAÇÃO =====
  // O UPDATE é condicional (`AND saldo_pts >= custoTotal`): o Postgres avalia
  // a guarda dentro da própria atualização, então pedidos simultâneos são
  // serializados e o saldo nunca fica negativo. A transação garante que ou
  // as duas coisas acontecem, ou nenhuma (nada de saldo debitado sem rodada).
  // Teto de multiplicador definido no painel admin (com cache de 10s).
  // Vem de fora da transação: é leitura de configuração, não de saldo.
  let teto = 0;
  let bonusConfig = null;
  try {
    const carregado = await carregarTeto();
    teto = carregado.teto;
    bonusConfig = carregado.config && carregado.config.bonus;
  } catch (e) {
    console.error('teto:', e.message);   // sem teto a rodada segue normal
  }

  const client = await pool.connect();
  let rodada;
  let saldoAntes;
  let saldoBonusDepois = 0;
  let streak;
  let bonusNovato = false;

  try {
    await client.query('BEGIN');

    // "Experiência do novato": usuário sem nenhum depósito pago, com bônus
    // de boas-vindas ainda disponível e dentro do limite de rodadas do painel.
    // A leitura fica dentro da transação (linha travada) para duas apostas
    // simultâneas não consumirem a mesma vaga favorecida.
    const estado = await client.query(
      `SELECT u.saldo_bonus,
              EXISTS (
                SELECT 1 FROM depositos d
                 WHERE d.user_id = u.id AND d.status = 'pago'
              ) AS tem_deposito,
              (SELECT COUNT(*)::int FROM rodadas r
                WHERE r.user_id = u.id AND r.bonus_novato = TRUE) AS rodadas_novato
         FROM usuarios u
        WHERE u.id = $1
        FOR UPDATE OF u`,
      [auth.userId]
    );
    if (estado.rows.length > 0) {
      const e = estado.rows[0];
      const novato = bonusConfig && bonusConfig.novato;
      bonusNovato = !!(
        bonusConfig && bonusConfig.ativo &&
        novato && novato.ativo &&
        !e.tem_deposito &&
        Number(e.saldo_bonus) > 0 &&
        Number(e.rodadas_novato) < Number(novato.rodadas || 0)
      );
    }

    const debitado = await client.query(
      `UPDATE usuarios
          SET saldo_pts   = saldo_pts - $1,
              saldo_bonus = GREATEST(0, saldo_bonus - $1)
        WHERE id = $2 AND saldo_pts >= $1
        RETURNING saldo_pts, saldo_bonus, streak`,
      [custoTotal, auth.userId]
    );

    if (debitado.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ erro: 'Saldo insuficiente' });
    }

    saldoAntes = debitado.rows[0].saldo_pts + custoTotal;
    saldoBonusDepois = debitado.rows[0].saldo_bonus || 0;
    streak = debitado.rows[0].streak || 0;

    const crashPoint = bonusNovato
      ? gerarCrashNovato(bonusConfig.novato)
      : gerarCrashPoint(teto);
    const result = await client.query(
      `INSERT INTO rodadas (user_id, valor, boost, boost_custo, crash_point, bonus_novato, start_time)
       VALUES ($1, $2, $3, $4, $5, $6, NOW()) RETURNING id`,
      [auth.userId, aposta, boostEscolhido, boostCusto, crashPoint, bonusNovato]
    );
    rodada = result.rows[0];

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('iniciar rodada:', e.message);
    return res.status(500).json({ erro: 'Não foi possível iniciar a rodada' });
  } finally {
    client.release();
  }

  // SEGURANÇA: o crash point NUNCA volta ao cliente. Quem conhece o valor
  // exato saca um tick antes dele em 100% das rodadas. O frontend apenas
  // anima a partir do relógio e pergunta ao servidor quando crashou.
  res.json({
    rodadaId: rodada.id,
    valorDebitado: aposta,
    boost: boostEscolhido,
    boostCusto,
    custoTotal,
    streak,
    novoSaldo: saldoAntes - custoTotal,
    saldoBonus: saldoBonusDepois
  });
};
