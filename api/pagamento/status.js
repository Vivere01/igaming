const Stripe = require('stripe');
const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { carregarTeto } = require('../../lib/config');
const { registrarCompraTx, enviarEventosPendentes, normalizarAtribuicao } = require('../../lib/tiktok');
const { registrarCompraMetaTx, enviarEventosMetaPendentes, normalizarAtribuicaoMeta } = require('../../lib/meta');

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
//
// BÔNUS DO PRIMEIRO DEPÓSITO (padrão: 100%):
//   • transacionado junto com o crédito — ou tudo, ou nada;
//   • a flag primeiro_deposito_bonus_aplicado + a contagem de depósitos
//     pagos impede bônus duplicado em retries e no webhook repetido;
//   • o bônus entra em saldo_bonus (não sacável até virar ganho jogando).
async function creditar(session) {
  const userId = session.metadata.userId;
  const sessionId = session.id;
  const pts = parseInt(session.metadata.pts || '0', 10);
  const centavos = session.amount_total || 0;

  const vazio = {
    ptsCreditados: 0,
    bonusCreditado: 0,
    primeiroDepositoBonus: false,
    valorReais: centavos / 100,
    novoSaldo: null,
    novoSaldoBonus: null
  };

  if (!Number.isInteger(pts) || pts <= 0) return vazio;

  let pctPrimeiroDeposito = 100;
  try {
    const { config } = await carregarTeto();
    if (config && config.bonus) {
      pctPrimeiroDeposito = config.bonus.ativo ? config.bonus.primeiroDepositoPct : 0;
    }
  } catch (e) {
    console.error('config bonus deposito:', e.message);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const u = await client.query(
      `SELECT email, saldo_pts, saldo_bonus, primeiro_deposito_bonus_aplicado,
              tiktok_ttclid, tiktok_ttp, meta_fbclid, meta_fbp
         FROM usuarios WHERE id = $1 FOR UPDATE`,
      [userId]
    );
    if (u.rows.length === 0) {
      await client.query('ROLLBACK');
      return { ...vazio, novoSaldo: 0, novoSaldoBonus: 0 };
    }

    // Atribuição: preferimos a gravada no cadastro; a da sessão da Stripe
    // (metadata) cobre quem criou a conta antes desta captura existir.
    const atribSessao = normalizarAtribuicao(session.metadata || {});
    const ttclidEvento = u.rows[0].tiktok_ttclid || atribSessao.ttclid || null;
    const ttpEvento = u.rows[0].tiktok_ttp || atribSessao.ttp || null;

    // Atribuição Meta (fbclid/fbp/fbc): mesma lógica — cadastro primeiro,
    // metadata da sessão cobre contas antigas.
    const atribMetaSessao = normalizarAtribuicaoMeta(session.metadata || {});
    const fbclidEvento = u.rows[0].meta_fbclid || atribMetaSessao.fbclid || null;
    const fbpEvento = u.rows[0].meta_fbp || atribMetaSessao.fbp || null;
    const fbcEvento = atribMetaSessao.fbc ||
      (fbclidEvento ? 'fb.1.' + new Date().getTime() + '.' + fbclidEvento : null);

    const anteriores = await client.query(
      `SELECT COUNT(*)::int AS total FROM depositos
        WHERE user_id = $1 AND status = 'pago' AND session_id <> $2`,
      [userId, sessionId]
    );

    const inserido = await client.query(
      `INSERT INTO depositos (user_id, session_id, valor_centavos, pts, status)
       VALUES ($1, $2, $3, $4, 'pago')
       ON CONFLICT (session_id) DO NOTHING
       RETURNING id`,
      [userId, sessionId, centavos, pts]
    );

    if (inserido.rows.length === 0) {
      // Esta sessão já tinha sido creditada (retorno + webhook, por exemplo).
      // Garante o evento de tracking mesmo se o primeiro crédito foi antes
      // desta tabela existir (ON CONFLICT mantém 1 evento por sessão).
      const evId = await registrarCompraTx(client, {
        userId, sessionId, centavos,
        ttclid: ttclidEvento, ttp: ttpEvento
      });
      const metaEvId = await registrarCompraMetaTx(client, {
        userId, sessionId, centavos,
        fbclid: fbclidEvento, fbp: fbpEvento, fbc: fbcEvento
      });
      await client.query('COMMIT');
      try { await enviarEventosPendentes(5); } catch (e) { console.error('tiktok eventos:', e.message); }
      try { await enviarEventosMetaPendentes(5); } catch (e) { console.error('meta eventos:', e.message); }
      return {
        ...vazio,
        jaCreditado: true,
        novoSaldo: u.rows[0].saldo_pts,
        novoSaldoBonus: u.rows[0].saldo_bonus || 0,
        tiktokEventId: evId,
        metaEventId: metaEvId,
        primeiroDepositoBonusAplicado: !!u.rows[0].primeiro_deposito_bonus_aplicado
      };
    }

    const primeiroDeposito =
      !u.rows[0].primeiro_deposito_bonus_aplicado && Number(anteriores.rows[0].total) === 0;
    const bonusCreditado = primeiroDeposito
      ? Math.round(pts * pctPrimeiroDeposito / 100)
      : 0;

    const upd = await client.query(
      `UPDATE usuarios
          SET saldo_pts = saldo_pts + $1,
              saldo_bonus = COALESCE(saldo_bonus, 0) + $2,
              primeiro_deposito_bonus_aplicado =
                primeiro_deposito_bonus_aplicado OR $3
        WHERE id = $4
        RETURNING saldo_pts, saldo_bonus, primeiro_deposito_bonus_aplicado`,
      [pts, bonusCreditado, primeiroDeposito, userId]
    );

    // Tracking de aquisição: MESMA transação do crédito. Se o processo cair
    // depois do COMMIT, o registro continua na outbox para reenvio.
    const tiktokEventId = await registrarCompraTx(client, {
      userId, sessionId, centavos,
      ttclid: ttclidEvento, ttp: ttpEvento
    });
    const metaEventId = await registrarCompraMetaTx(client, {
      userId, sessionId, centavos,
      fbclid: fbclidEvento, fbp: fbpEvento, fbc: fbcEvento
    });

    await client.query('COMMIT');

    // Envio imediato quando há token (falha aqui nunca desfaz o depósito).
    try { await enviarEventosPendentes(5); } catch (e) { console.error('tiktok eventos:', e.message); }
    try { await enviarEventosMetaPendentes(5); } catch (e) { console.error('meta eventos:', e.message); }

    return {
      tiktokEventId,
      metaEventId,
      ptsCreditados: pts,
      bonusCreditado,
      primeiroDepositoBonus: primeiroDeposito,
      primeiroDepositoBonusAplicado: !!upd.rows[0].primeiro_deposito_bonus_aplicado,
      valorReais: centavos / 100,
      novoSaldo: upd.rows[0].saldo_pts,
      novoSaldoBonus: upd.rows[0].saldo_bonus || 0
    };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
