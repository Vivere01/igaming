const Stripe = require('stripe');
const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');
const { carregarTeto } = require('../../lib/config');
const { normalizarAtribuicao } = require('../../lib/tiktok');
const { normalizarAtribuicaoMeta } = require('../../lib/meta');

// Conversão: R$ 1,00 = 100 pts
const PTS_POR_REAL = 100;
const MINIMO_CENTAVOS = 2000;    // R$ 20,00
const MAXIMO_CENTAVOS = 1000000; // R$ 10.000,00

const SITE_URL = process.env.SITE_URL || 'https://igaming-eta.vercel.app';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const auth = verificarToken(req);
  if (!auth) return res.status(401).json({ erro: 'Não autorizado' });

  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(500).json({ erro: 'Pagamento não configurado (Stripe ausente)' });
  }

  await initDB();

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const { valorReais } = req.body;

  const reais = parseFloat(String(valorReais).replace(',', '.'));
  if (!reais || isNaN(reais)) return res.status(400).json({ erro: 'Informe um valor válido' });

  const centavos = Math.round(reais * 100);

  if (centavos < MINIMO_CENTAVOS) {
    return res.status(400).json({ erro: 'Valor mínimo de R$ 20,00' });
  }
  if (centavos > MAXIMO_CENTAVOS) {
    return res.status(400).json({ erro: 'Valor máximo de R$ 10.000,00' });
  }

  const pts = Math.round(reais * PTS_POR_REAL);

  // Estimativa do bônus de primeiro depósito (o crédito definitivo acontece
  // em pagamento/status, na transação idempotente). Só vale se este ainda
  // for o primeiro depósito pago do usuário.
  let bonusPrimeiroDepositoPct = 100;
  let bonusPrimeiroDepositoPts = 0;
  let ttclidSessao = '';
  let ttpSessao = '';
  let fbclidSessao = '';
  let fbpSessao = '';
  let fbcSessao = '';
  try {
    const [{ config }, historico] = await Promise.all([
      carregarTeto(),
      pool.query(
        `SELECT primeiro_deposito_bonus_aplicado, tiktok_ttclid, tiktok_ttp,
                meta_fbclid, meta_fbp,
                (SELECT COUNT(*)::int FROM depositos
                  WHERE user_id = usuarios.id AND status = 'pago') AS total_depositos
           FROM usuarios WHERE id = $1`,
        [auth.userId]
      )
    ]);
    if (config && config.bonus) {
      bonusPrimeiroDepositoPct = config.bonus.ativo ? config.bonus.primeiroDepositoPct : 0;
    }
    const u = historico.rows[0];
    if (u && !u.primeiro_deposito_bonus_aplicado && Number(u.total_depositos) === 0) {
      bonusPrimeiroDepositoPts = Math.round(pts * bonusPrimeiroDepositoPct / 100);
    }

    // Atribuição TikTok + Meta: usa a do cadastro; se o navegador trouxer uma
    // nova (conta criada antes da captura), grava só se o usuário ainda não tiver.
    const atribReq = normalizarAtribuicao((req.body || {}).atribuicao);
    const atribMetaReq = normalizarAtribuicaoMeta((req.body || {}).atribuicao);
    ttclidSessao = (u && u.tiktok_ttclid) || atribReq.ttclid || '';
    ttpSessao = (u && u.tiktok_ttp) || atribReq.ttp || '';
    fbclidSessao = (u && u.meta_fbclid) || atribMetaReq.fbclid || '';
    fbpSessao = (u && u.meta_fbp) || atribMetaReq.fbp || '';
    fbcSessao = atribMetaReq.fbc || (fbclidSessao ? 'fb.1.' + Date.now() + '.' + fbclidSessao : '');
    if (u && atribReq.ttclid && !u.tiktok_ttclid) {
      await pool.query(
        `UPDATE usuarios
            SET tiktok_ttclid = $2,
                tiktok_ttp = COALESCE(NULLIF(tiktok_ttp, ''), $3),
                atribuicao_at = COALESCE(atribuicao_at, NOW())
          WHERE id = $1 AND COALESCE(tiktok_ttclid, '') = ''`,
        [auth.userId, atribReq.ttclid, atribReq.ttp || null]
      ).catch(() => {});
    }
    if (u && atribMetaReq.fbclid && !u.meta_fbclid) {
      await pool.query(
        `UPDATE usuarios
            SET meta_fbclid = $2,
                meta_fbp = COALESCE(NULLIF(meta_fbp, ''), $3),
                atribuicao_at = COALESCE(atribuicao_at, NOW())
          WHERE id = $1 AND COALESCE(meta_fbclid, '') = ''`,
        [auth.userId, atribMetaReq.fbclid, atribMetaReq.fbp || null]
      ).catch(() => {});
    }
  } catch (e) {
    console.error('estimativa bonus deposito:', e.message);
  }

  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card', 'pix', 'boleto'],
      line_items: [
        {
          price_data: {
            currency: 'brl',
            product_data: {
              name: `${pts.toLocaleString('pt-BR')} pontos`,
              description: 'Saque no Tempo - Pacote de pontos',
            },
            unit_amount: centavos,
          },
          quantity: 1,
        },
      ],
      mode: 'payment',
      // Aparece na fatura do cartão e no boleto. Antes usava o padrão
      // da conta ("A CONTA"), genérico e propenso a contestação.
      // No Checkout o parâmetro é aninhado em payment_intent_data —
      // direto na raiz a Stripe rejeita com "unknown parameter".
      payment_intent_data: {
        statement_descriptor: 'SAQUE NO TEMPO',
        // Atribuição da campanha também viaja no pagamento: dá para cruzar
        // usuário ↔ clique do anúncio direto no painel da Stripe.
        ...(ttclidSessao || ttpSessao ? {
          metadata: {
            ...(ttclidSessao ? { ttclid: ttclidSessao } : {}),
            ...(ttpSessao ? { ttp: ttpSessao } : {})
          }
        } : {}),      },
      success_url: `${SITE_URL}/?pagamento=ok&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}/?pagamento=cancelado`,
      metadata: {
        userId: auth.userId,
        pts: String(pts),
        ...(ttclidSessao ? { ttclid: ttclidSessao } : {}),
        ...(ttpSessao ? { ttp: ttpSessao } : {}),
        ...(fbclidSessao ? { fbclid: fbclidSessao } : {}),
        ...(fbpSessao ? { fbp: fbpSessao } : {}),
        ...(fbcSessao ? { fbc: fbcSessao } : {}),
      },
    });

    res.json({
      url: session.url,
      sessionId: session.id,
      pts,
      bonusPrimeiroDepositoPts,
      bonusPrimeiroDepositoPct,
      valorReais: centavos / 100,
    });
  } catch (e) {
    console.error('Stripe error:', e.message);
    res.status(500).json({ erro: 'Não foi possível iniciar o pagamento: ' + e.message });
  }
};
