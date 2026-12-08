const { pool, initDB } = require('../../lib/db');
const { exigirAdmin } = require('../../lib/admin');

module.exports = async (req, res) => {
  const auth = await exigirAdmin(req);
  if (!auth) return res.status(403).json({ erro: 'Acesso restrito a administradores' });

  await initDB();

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
};
