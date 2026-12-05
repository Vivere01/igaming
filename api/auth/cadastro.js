const { pool, initDB } = require('../../lib/db');
const { gerarToken } = require('../../lib/auth');
const bcrypt = require('bcryptjs');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  await initDB();
  const { email, senha } = req.body;

  if (!email || !senha) return res.status(400).json({ erro: 'Email e senha obrigatórios' });
  if (senha.length < 6) return res.status(400).json({ erro: 'Senha mínima de 6 caracteres' });

  const existe = await pool.query('SELECT id FROM usuarios WHERE email = $1', [email]);
  if (existe.rows.length > 0) return res.status(409).json({ erro: 'Email já cadastrado' });

  const senhaHash = bcrypt.hashSync(senha, 10);
  const result = await pool.query(
    'INSERT INTO usuarios (email, senha_hash) VALUES ($1, $2) RETURNING id, email, saldo_pts',
    [email, senhaHash]
  );

  const usuario = result.rows[0];
  const token = gerarToken(usuario);

  res.json({
    token,
    usuario: { id: usuario.id, email: usuario.email, saldoPts: usuario.saldo_pts }
  });
};
