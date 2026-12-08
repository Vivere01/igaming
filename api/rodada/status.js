const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { calcularMult } = require('../../lib/crash');

module.exports = async (req, res) => {
  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  await initDB();
  const { id } = req.query;

  if (!id) return res.status(400).json({ erro: 'ID da rodada não informado' });

  const result = await pool.query(
    'SELECT * FROM rodadas WHERE id = $1 AND user_id = $2',
    [id, auth.userId]
  );

  if (result.rows.length === 0) return res.status(404).json({ erro: 'Rodada não encontrada' });

  const rodada = result.rows[0];
  const crashPoint = parseFloat(rodada.crash_point);
  const mult = calcularMult(rodada.start_time, crashPoint);
  const crashed = mult >= crashPoint;

  res.json({
    rodadaId: rodada.id,
    multiplicador: mult,
    // O crash point só é revelado DEPOIS que a rodada acabou. Antes disso,
    // expô-lo permitiria sacar um tick antes dele em qualquer rodada.
    crashPoint: crashed ? crashPoint : null,
    crashed,
    resultado: rodada.resultado,
    pagamento: rodada.pagamento
  });
};
