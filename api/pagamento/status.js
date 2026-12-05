const Stripe = require('stripe');
const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');

// Confere o pagamento direto com a Stripe e credita os pontos.
// Idempotente: usa o session_id UNIQUE para nunca creditar duas vezes.
module.exports = async (req, res) => {
  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(500).json({ erro: 'Pagamento não configurado' });
  }

  await initDB();

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const { session_id } = req.query;

  if (!session_id || typeof session_id !== 'string') {
    return res.status(400).json({ erro: 'session_id ausente' });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(session_id);

    // Segurança: a sessão precisa pertencer a quem está pedindo
    if (!session.metadata || session.metadata.userId !== auth.userId) {
      return res.status(403).json({ erro: 'Sessão não pertence a este usuário' });
    }

    const pago = session.payment_status === 'paid';
    const pts = parseInt(session.metadata.pts || '0', 10);
    const centavos = session.amount_total || 0;

    if (!pago) {
      return res.json({ pago: false, status: session.status });
    }

    // ===== CRÉDITO IDEMPOTENTE =====
    const inserido = await pool.query(
      `INSERT INTO depositos (user_id, session_id, valor_centavos, pts, status)
       VALUES ($1, $2, $3, $4, 'pago')
       ON CONFLICT (session_id) DO NOTHING
       RETURNING id`,
      [auth.userId, session_id, centavos, pts]
    );

    let novoSaldo;

    if (inserido.rows.length > 0) {
      // Primeira vez que vemos esta sessão → credita
      const upd = await pool.query(
        'UPDATE usuarios SET saldo_pts = saldo_pts + $1 WHERE id = $2 RETURNING saldo_pts',
        [pts, auth.userId]
      );
      novoSaldo = upd.rows[0].saldo_pts;
    } else {
      // Já creditado antes → só retorna o saldo atual
      const atual = await pool.query('SELECT saldo_pts FROM usuarios WHERE id = $1', [auth.userId]);
      novoSaldo = atual.rows[0].saldo_pts;
    }

    res.json({
      pago: true,
      ptsCreditados: inserido.rows.length > 0 ? pts : 0,
      valorReais: centavos / 100,
      novoSaldo,
    });
  } catch (e) {
    console.error('Stripe status error:', e.message);
    res.status(500).json({ erro: 'Falha ao consultar pagamento: ' + e.message });
  }
};
