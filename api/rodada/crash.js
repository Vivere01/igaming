const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { calcularMult } = require('../../lib/crash');

// Processa a DERROTA no servidor:
//  - aplica reembolso do 🛡️ Escudo
//  - zera o streak (a menos que ⚡ Raio)
//  - marca a rodada como processada (evita duplo crédito)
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

  // Já processada (vitória ou crash anterior)
  if (rodada.crash_processed) {
    const u = await pool.query('SELECT saldo_pts, saldo_bonus, streak FROM usuarios WHERE id = $1', [auth.userId]);
    return res.json({
      jaProcessado: true,
      reembolso: 0,
      efeitos: [],
      streak: u.rows[0].streak || 0,
      saldoNovo: u.rows[0].saldo_pts,
      saldoBonus: u.rows[0].saldo_bonus || 0
    });
  }

  const crashPoint = parseFloat(rodada.crash_point);
  const mult = calcularMult(rodada.start_time, crashPoint);

  // Ainda voando — crash não aconteceu
  if (mult < crashPoint) {
    return res.status(400).json({ erro: 'A rodada ainda está em voo' });
  }

  // ===== REEMBOLSO DO ESCUDO =====
  let reembolso = 0;
  const efeitos = [];

  if (rodada.boost === 'escudo') {
    reembolso = Math.floor(rodada.valor * 0.5);
    efeitos.push('🛡️ Escudo: devolveu 50% da aposta');
  }

  // ===== STREAK =====
  const userResult = await pool.query(
    'SELECT streak FROM usuarios WHERE id = $1',
    [auth.userId]
  );
  let streak = userResult.rows[0].streak || 0;
  const streakAntes = streak;

  if (rodada.boost === 'raio') {
    efeitos.push('⚡ Raio: streak mantido');
  } else {
    streak = 0;
  }

  // ===== GRAVAR (condicional: só UMA requisição processa a derrota) =====
  // Sem a guarda, N POSTs simultâneos passavam no SELECT acima e creditavam
  // o reembolso do escudo N vezes.
  const gravado = await pool.query(
    `UPDATE rodadas
        SET crash_processed = TRUE, resultado = 'perdeu'
      WHERE id = $1 AND saque_mult IS NULL AND crash_processed = FALSE
      RETURNING id`,
    [rodadaId]
  );
  if (gravado.rows.length === 0) {
    const u = await pool.query('SELECT saldo_pts, saldo_bonus, streak FROM usuarios WHERE id = $1', [auth.userId]);
    return res.json({
      jaProcessado: true,
      reembolso: 0,
      efeitos: [],
      streak: u.rows[0].streak || 0,
      saldoNovo: u.rows[0].saldo_pts,
      saldoBonus: u.rows[0].saldo_bonus || 0
    });
  }

  let atualizado;
  if (reembolso > 0) {
    atualizado = await pool.query(
      `UPDATE usuarios
          SET saldo_pts = saldo_pts + $1, streak = $2
        WHERE id = $3
        RETURNING saldo_pts, saldo_bonus`,
      [reembolso, streak, auth.userId]
    );
  } else {
    atualizado = await pool.query(
      `UPDATE usuarios
          SET streak = $1
        WHERE id = $2
        RETURNING saldo_pts, saldo_bonus`,
      [streak, auth.userId]
    );
  }

  res.json({
    reembolso,
    efeitos,
    streak,
    streakPerdido: streakAntes > 0 && streak === 0 ? streakAntes : 0,
    saldoNovo: atualizado.rows[0].saldo_pts,
    saldoBonus: atualizado.rows[0].saldo_bonus || 0
  });
};
