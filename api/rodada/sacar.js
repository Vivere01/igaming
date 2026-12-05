const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { calcularMult } = require('../../lib/crash');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const { rodadaId } = req.body;

  if (!rodadaId) return res.status(400).json({ erro: 'ID da rodada não informado' });

  const result = await pool.query(
    'SELECT * FROM rodadas WHERE id = $1 AND user_id = $2',
    [rodadaId, auth.userId]
  );

  if (result.rows.length === 0) return res.status(404).json({ erro: 'Rodada não encontrada' });

  const rodada = result.rows[0];

  if (rodada.saque_mult !== null) return res.status(400).json({ erro: 'Já finalizada' });
  if (rodada.crash_processed) return res.status(400).json({ erro: 'Já finalizada' });

  const crashPoint = parseFloat(rodada.crash_point);
  const mult = calcularMult(rodada.start_time, crashPoint);

  if (mult >= crashPoint) {
    return res.status(400).json({ erro: 'Crash aconteceu, não é possível sacar' });
  }

  // ===== PAGAMENTO BASE =====
  let pagamento = Math.floor(rodada.valor * mult);
  const efeitos = [];
  const boost = rodada.boost;

  // ===== CARTAS DE BOOST =====
  if (boost === 'fogo' && mult >= 2) {
    pagamento = Math.floor(pagamento * 2);
    efeitos.push('🔥 Fogo: dobro no saque');
  }
  if (boost === 'sorte') {
    pagamento = Math.floor(pagamento * 1.3);
    efeitos.push('🍀 Sorte: +30%');
  }
  if (boost === 'diamante' && mult >= 3) {
    pagamento = Math.floor(pagamento * 1.5);
    efeitos.push('💎 Diamante: +50% acima de 3x');
  }
  if (boost === 'escudo') {
    efeitos.push('🛡️ Escudo: ativo (só protege na derrota)');
  }
  if (boost === 'raio') {
    efeitos.push('⚡ Raio: streak protegido');
  }

  // ===== STREAK BONUS =====
  const userResult = await pool.query(
    'SELECT streak FROM usuarios WHERE id = $1',
    [auth.userId]
  );
  let streak = userResult.rows[0].streak || 0;
  const bonusPct = Math.min(streak, 5) * 10; // +10% por acerto, máx +50%

  if (bonusPct > 0) {
    pagamento = Math.floor(pagamento * (1 + bonusPct / 100));
    efeitos.push(`🔥 Streak +${bonusPct}%`);
  }

  const novoStreak = streak + 1;

  // ===== GRAVAR =====
  await pool.query(
    `UPDATE rodadas
     SET saque_mult = $1, pagamento = $2, resultado = 'venceu', crash_processed = TRUE
     WHERE id = $3`,
    [mult, pagamento, rodadaId]
  );

  const credited = await pool.query(
    'UPDATE usuarios SET saldo_pts = saldo_pts + $1, streak = $2 WHERE id = $3 RETURNING saldo_pts',
    [pagamento, novoStreak, auth.userId]
  );

  res.json({
    multiplicador: mult,
    pagamento,
    efeitos,
    streak: novoStreak,
    streakBonus: bonusPct,
    saldoNovo: credited.rows[0].saldo_pts
  });
};
