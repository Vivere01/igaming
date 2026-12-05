const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { gerarCrashPoint } = require('../../lib/crash');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const { valor } = req.body;

  if (!valor || valor <= 0) return res.status(400).json({ erro: 'Valor inválido' });

  // Verificar saldo
  const userResult = await pool.query('SELECT saldo_pts FROM usuarios WHERE id = $1', [auth.userId]);
  if (userResult.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });

  const saldo = userResult.rows[0].saldo_pts;
  if (saldo < valor) return res.status(400).json({ erro: 'Saldo insuficiente' });

  // Debitar aposta
  await pool.query('UPDATE usuarios SET saldo_pts = saldo_pts - $1 WHERE id = $2', [valor, auth.userId]);

  // Criar rodada
  const crashPoint = gerarCrashPoint();
  const result = await pool.query(
    `INSERT INTO rodadas (user_id, valor, crash_point, start_time)
     VALUES ($1, $2, $3, NOW()) RETURNING id, crash_point`,
    [auth.userId, valor, crashPoint]
  );

  const rodada = result.rows[0];

  res.json({
    rodadaId: rodada.id,
    crashPoint: rodada.crash_point,
    valorDebitado: valor,
    novoSaldo: saldo - valor
  });
};
