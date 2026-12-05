const { pool, initDB } = require('../lib/db');
const { verificarToken } = require('../lib/auth');

module.exports = async (req, res) => {
  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const result = await pool.query('SELECT saldo_pts FROM usuarios WHERE id = $1', [auth.userId]);
  if (result.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });

  res.json({ saldoPts: result.rows[0].saldo_pts });
};
