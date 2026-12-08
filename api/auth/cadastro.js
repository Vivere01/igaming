const { pool, initDB } = require('../../lib/db');
const { gerarToken } = require('../../lib/auth');
const { carregarTeto } = require('../../lib/config');
const bcrypt = require('bcryptjs');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  await initDB();
  const entrada = req.body || {};
  const email = String(entrada.email || '').trim().toLowerCase();
  const senha = String(entrada.senha || '');

  if (!email || !senha) return res.status(400).json({ erro: 'Email e senha obrigatórios' });
  if (!/^[^\s@<>\"']+@[^\s@<>\"']+\.[^\s@<>\"']+$/.test(email)) {
    return res.status(400).json({ erro: 'Informe um e-mail válido' });
  }
  if (senha.length < 6) return res.status(400).json({ erro: 'Senha mínima de 6 caracteres' });

  const existe = await pool.query('SELECT id FROM usuarios WHERE LOWER(email) = $1', [email]);
  if (existe.rows.length > 0) return res.status(409).json({ erro: 'Email já cadastrado' });

  // Bônus de boas-vindas configurável no painel (padrão: R$ 20,00 = 2.000 pts).
  // Ele entra como saldo_bonus: jogável desde o primeiro clique, mas não sacável.
  let bonusBoasVindas = 2000;
  try {
    const { config } = await carregarTeto();
    if (config && config.bonus) {
      bonusBoasVindas = config.bonus.ativo ? config.bonus.boasVindasPts : 0;
    }
  } catch (e) {
    console.error('config bonus cadastro:', e.message);
  }

  const senhaHash = bcrypt.hashSync(senha, 10);
  const result = await pool.query(
    `INSERT INTO usuarios (email, senha_hash, saldo_pts, saldo_bonus)
     VALUES ($1, $2, $3, $4)
     RETURNING id, email, saldo_pts, saldo_bonus, primeiro_deposito_bonus_aplicado`,
    [email, senhaHash, bonusBoasVindas, bonusBoasVindas]
  );

  const usuario = result.rows[0];
  const token = gerarToken(usuario);

  res.json({
    token,
    usuario: {
      id: usuario.id,
      email: usuario.email,
      saldoPts: usuario.saldo_pts,
      saldoBonus: usuario.saldo_bonus,
      saldoSacavel: Math.max(0, usuario.saldo_pts - usuario.saldo_bonus),
      bonusBoasVindas,
      primeiroDepositoBonusAplicado: !!usuario.primeiro_deposito_bonus_aplicado
    }
  });
};
