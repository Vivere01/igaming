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

  // Buscar rodada
  const result = await pool.query(
    'SELECT * FROM rodadas WHERE id = $1 AND user_id = $2',
    [rodadaId, auth.userId]
  );

  if (result.rows.length === 0) return res.status(404).json({ erro: 'Rodada não encontrada' });

  const rodada = result.rows[0];

  // Já sacou ou já crashou?
  if (rodada.saque_mult !== null) return res.status(400).json({ erro: 'Já finalizada' });
  if (rodada.resultado !== 'perdeu') return res.status(400).json({ erro: 'Já finalizada' });

  const crashPoint = parseFloat(rodada.crash_point);
  const mult = calcularMult(rodada.start_time, crashPoint);

  // Se já crashou, não pode sacar
  if (mult >= crashPoint) {
    return res.status(400).json({ erro: 'Crash aconteceu, não é possível sacar' });
  }

  // Calcular pagamento
  const pagamento = Math.floor(rodada.valor * mult);

  // Atualizar rodada
  await pool.query(
    'UPDATE rodadas SET saque_mult = $1, pagamento = $2, resultado = $3 WHERE id = $4',
    [mult, pagamento, 'venceu', rodadaId]
  );

  // Creditar saldo
  const userResult = await pool.query(
    'UPDATE usuarios SET saldo_pts = saldo_pts + $1 WHERE id = $2 RETURNING saldo_pts',
    [pagamento, auth.userId]
  );

  res.json({
    multiplicador: mult,
    pagamento,
    saldoNovo: userResult.rows[0].saldo_pts
  });
};
