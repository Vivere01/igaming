const { pool, initDB } = require('../../lib/db');
const { exigirAdmin } = require('../../lib/admin');

module.exports = async (req, res) => {
  const auth = await exigirAdmin(req);
  if (!auth) return res.status(403).json({ erro: 'Acesso restrito a administradores' });

  await initDB();

  if (req.method === 'PUT') {
    // Creditar/Debitar saldo
    const { userId, ajuste } = req.body;
    if (!userId || ajuste === undefined) return res.status(400).json({ erro: 'Parâmetros obrigatórios' });

    const n = Number(ajuste);
    if (!Number.isInteger(n) || Math.abs(n) > 100000000) {
      return res.status(400).json({ erro: 'Ajuste inválido (inteiro até 100.000.000)' });
    }

    const result = await pool.query(
      `UPDATE usuarios
         SET saldo_pts = GREATEST(0, saldo_pts + $1)
       WHERE id = $2
       RETURNING id, email, saldo_pts, saldo_bonus`,
      [n, userId]
    );

    if (result.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });

    return res.json({ usuario: result.rows[0] });
  }

  if (req.method === 'GET') {
    const { id } = req.query;
    if (id) {
      const result = await pool.query('SELECT id, email, saldo_pts, created_at FROM usuarios WHERE id = $1', [id]);
      if (result.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });
      return res.json(result.rows[0]);
    }

    const result = await pool.query('SELECT id, email, saldo_pts, created_at FROM usuarios ORDER BY created_at DESC LIMIT 50');
    return res.json(result.rows);
  }

  res.status(405).json({ erro: 'Método não permitido' });
};
