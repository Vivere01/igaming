const { pool, initDB } = require('../lib/db');
const { verificarToken } = require('../lib/auth');
const { carregarTeto } = require('../lib/config');

module.exports = async (req, res) => {
  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const result = await pool.query(
    `SELECT u.id, u.email, u.saldo_pts, u.saldo_bonus, u.streak,
            u.primeiro_deposito_bonus_aplicado,
            EXISTS (
              SELECT 1 FROM depositos d
               WHERE d.user_id = u.id AND d.status = 'pago'
            ) AS tem_deposito
       FROM usuarios u
      WHERE u.id = $1`,
    [auth.userId]
  );
  if (result.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });

  const u = result.rows[0];
  const saldoBonus = u.saldo_bonus || 0;
  let bonusPrimeiroDepositoPct = 100;
  try {
    const { config } = await carregarTeto();
    if (config && config.bonus) {
      bonusPrimeiroDepositoPct = config.bonus.ativo ? config.bonus.primeiroDepositoPct : 0;
    }
  } catch (e) {
    console.error('config bonus saldo:', e.message);
  }

  res.json({
    id: u.id,
    email: u.email,
    saldoPts: u.saldo_pts,
    saldoBonus,
    saldoSacavel: Math.max(0, u.saldo_pts - saldoBonus),
    streak: u.streak || 0,
    temDeposito: !!u.tem_deposito,
    primeiroDepositoBonusAplicado: !!u.primeiro_deposito_bonus_aplicado,
    bonusPrimeiroDepositoPct,
    primeiroDepositoBonusPendente: !u.tem_deposito && !u.primeiro_deposito_bonus_aplicado
  });
};
