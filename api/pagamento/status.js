const Stripe = require('stripe');
const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');

// ============================================================
// UMA função para duas rotas (o plano Hobby permite 12):
//   /api/pagamento/status   → jogador confirma o retorno do checkout
//   /api/pagamento/webhook  → Stripe avisa que o pagamento caiu
//
// Sem o webhook, os pontos só seriam creditados se o jogador
// voltasse para a página de sucesso. No boleto isso pode levar
// dias (ele fecha a aba e o depósito fica sem creditar).
// ============================================================
function ehWebhook(req) {
  if (req.query && req.query.rota === 'webhook') return true;
  const url = String(req.url || req.originalUrl || '');
  return url.indexOf('/api/pagamento/webhook') !== -1;
}

module.exports = async (req, res) => {
  if (ehWebhook(req)) return webhook(req, res);

  // ---------------- JOGADOR: confere o retorno ----------------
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

    if (session.payment_status !== 'paid') {
      return res.json({ pago: false, status: session.status });
    }

    const r = await creditar(session);
    res.json({ pago: true, ...r });
  } catch (e) {
    console.error('Stripe status error:', e.message);
    res.status(500).json({ erro: 'Falha ao consultar pagamento: ' + e.message });
  }
};

// ============================================================
//  WEBHOOK DA STRIPE
// ============================================================
// Não verificamos a assinatura com o corpo bruto porque o runtime
// do Vercel já nos entrega o JSON parseado. Em vez disso usamos o
// id da sessão apenas como PONTEIRO e reconsultamos a Stripe com a
// nossa própria chave: o payload é tratado como não confiável, e um
// evento forjado não consegue creditar nada (a sessão não existe
// ou não está paga).
const EVENTOS_PAGAMENTO = [
  'checkout.session.completed',            // cartão / PIX confirmado
  'checkout.session.async_payment_succeeded', // boleto compensado
  'checkout.session.async_payment_failed',    // boleto vencido
];

async function webhook(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(500).json({ erro: 'Stripe não configurado' });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const evento = req.body || {};
  const tipo = evento.type;
  const obj = evento.data && evento.data.object;
  const sessionId = obj && obj.id;

  // Responder 200 cedo evita que a Stripe reenvie eventos sem interesse.
  if (!EVENTOS_PAGAMENTO.includes(tipo)) return res.json({ ok: true, ignorado: true });
  if (typeof sessionId !== 'string' || !sessionId.startsWith('cs_')) {
    return res.json({ ok: true, ignorado: true });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    // Boleto ainda compensado, ou evento de falha: nada a creditar.
    if (session.payment_status !== 'paid') {
      return res.json({ ok: true, status: session.payment_status });
    }
    if (!session.metadata || !session.metadata.userId) {
      return res.json({ ok: true, semMetadata: true });
    }

    await initDB();
    const r = await creditar(session);
    res.json({ ok: true, ...r });
  } catch (e) {
    // Erro permanente (sessão não existe / id malformado): não adianta a
    // Stripe reenviar — responder 200 evita retry infinito e nada é creditado.
    if (e && (e.type === 'StripeInvalidRequestError' || e.statusCode === 404)) {
      return res.json({ ok: true, ignorado: true, motivo: 'sessao_inexistente' });
    }

    console.error('webhook pagamento:', e.message);
    // 500 faz a Stripe reenviar — certo para falha transitória.
    res.status(500).json({ erro: 'Falha ao processar' });
  }
}

// ============================================================
//  CRÉDITO IDEMPOTENTE (usado pelo retorno E pelo webhook)
// ============================================================
// O INSERT com ON CONFLICT (session_id) DO NOTHING garante que
// mesmo dois eventos simultâneos creditam uma única vez.
async function creditar(session) {
  const userId = session.metadata.userId;
  const sessionId = session.id;
  const pts = parseInt(session.metadata.pts || '0', 10);
  const centavos = session.amount_total || 0;

  if (!Number.isInteger(pts) || pts <= 0) {
    return { ptsCreditados: 0, valorReais: centavos / 100, novoSaldo: null };
  }

  const inserido = await pool.query(
    `INSERT INTO depositos (user_id, session_id, valor_centavos, pts, status)
     VALUES ($1, $2, $3, $4, 'pago')
     ON CONFLICT (session_id) DO NOTHING
     RETURNING id`,
    [userId, sessionId, centavos, pts]
  );

  let novoSaldo;

  if (inserido.rows.length > 0) {
    // Primeira vez que vemos esta sessão → credita
    const upd = await pool.query(
      'UPDATE usuarios SET saldo_pts = saldo_pts + $1 WHERE id = $2 RETURNING saldo_pts',
      [pts, userId]
    );
    novoSaldo = upd.rows[0] ? upd.rows[0].saldo_pts : 0;
  } else {
    // Já creditado antes → só retorna o saldo atual
    const atual = await pool.query('SELECT saldo_pts FROM usuarios WHERE id = $1', [userId]);
    novoSaldo = atual.rows[0] ? atual.rows[0].saldo_pts : 0;
  }

  return {
    ptsCreditados: inserido.rows.length > 0 ? pts : 0,
    valorReais: centavos / 100,
    novoSaldo,
  };
}
