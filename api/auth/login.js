const { pool, initDB } = require('../../lib/db');
const { gerarToken } = require('../../lib/auth');
const bcrypt = require('bcryptjs');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  await initDB();
  const { email, senha } = req.body;

  if (!email || !senha) return res.status(400).json({ erro: 'Email e senha obrigatórios' });

  const result = await pool.query('SELECT * FROM usuarios WHERE LOWER(email) = LOWER($1)', [String(email).trim()]);
  if (result.rows.length === 0) return res.status(401).json({ erro: 'Credenciais inválidas' });

  const usuario = result.rows[0];
  if (!bcrypt.compareSync(senha, usuario.senha_hash)) {
    return res.status(401).json({ erro: 'Credenciais inválidas' });
  }

  const token = gerarToken(usuario);

  res.json({
    token,
    usuario: {
      id: usuario.id,
      email: usuario.email,
      saldoPts: usuario.saldo_pts,
      saldoBonus: usuario.saldo_bonus || 0,
      saldoSacavel: Math.max(0, usuario.saldo_pts - (usuario.saldo_bonus || 0)),
      primeiroDepositoBonusAplicado: !!usuario.primeiro_deposito_bonus_aplicado
    }
  });
};
