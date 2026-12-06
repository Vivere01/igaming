const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { gerarCrashPoint } = require('../../lib/crash');

const BOOSTS_VALIDOS = ['escudo', 'fogo', 'sorte', 'diamante', 'raio'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const { valor, boost } = req.body;

  if (!valor || valor <= 0) return res.status(400).json({ erro: 'Valor inválido' });

  // Valida boost
  let boostEscolhido = null;
  if (boost) {
    if (!BOOSTS_VALIDOS.includes(boost)) return res.status(400).json({ erro: 'Boost inválido' });
    boostEscolhido = boost;
  }

  // Custo da carta: 10% da aposta (mín 10 pts)
  const boostCusto = boostEscolhido ? Math.max(10, Math.floor(valor * 0.1)) : 0;
  const custoTotal = valor + boostCusto;

  // Verificar saldo
  const userResult = await pool.query('SELECT saldo_pts, streak FROM usuarios WHERE id = $1', [auth.userId]);
  if (userResult.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });

  const saldo = userResult.rows[0].saldo_pts;
  const streak = userResult.rows[0].streak || 0;

  if (saldo < custoTotal) {
    return res.status(400).json({ erro: `Saldo insuficiente (precisa de ${custoTotal} pts com o boost)` });
  }

  // Debitar aposta + custo do boost (de forma atômica)
  await pool.query(
    'UPDATE usuarios SET saldo_pts = saldo_pts - $1 WHERE id = $2',
    [custoTotal, auth.userId]
  );

  // Criar rodada
  const crashPoint = gerarCrashPoint();
  const result = await pool.query(
    `INSERT INTO rodadas (user_id, valor, boost, boost_custo, crash_point, start_time)
     VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING id, crash_point`,
    [auth.userId, valor, boostEscolhido, boostCusto, crashPoint]
  );

  const rodada = result.rows[0];

  res.json({
    rodadaId: rodada.id,
    // NUMERIC do Postgres volta como string — força número p/ animação do cliente
    crashPoint: parseFloat(rodada.crash_point),
    valorDebitado: valor,
    boost: boostEscolhido,
    boostCusto,
    custoTotal,
    streak,
    novoSaldo: saldo - custoTotal
  });
};
