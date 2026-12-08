const Stripe = require('stripe');
const { pool, initDB } = require('../../lib/db');
const { verificarToken } = require('../../lib/auth');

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
      },
      success_url: `${SITE_URL}/?pagamento=ok&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}/?pagamento=cancelado`,
      metadata: {
        userId: auth.userId,
        pts: String(pts),
      },
    });

    res.json({
      url: session.url,
      sessionId: session.id,
      pts,
      valorReais: centavos / 100,
    });
  } catch (e) {
    console.error('Stripe error:', e.message);
    res.status(500).json({ erro: 'Não foi possível iniciar o pagamento: ' + e.message });
  }
};
