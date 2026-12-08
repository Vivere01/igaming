const crypto = require('crypto');
const { pool } = require('./db');

// ============================================================
//  TIKTOK EVENTS API (server-side)
// ============================================================
// O pixel do navegador perde eventos quando o jogador paga PIX/boleto e
// fecha a aba, ou quando o webhook credita antes do retorno. Por isso a
// compra é registrada AQUI, no servidor, na confirmação do pagamento
// (retorno da Stripe ou webhook) — a Stripe é a fonte da verdade do valor.
//
// event_id determinístico ("purchase_<session_id>"): o Purchase do pixel
// usa o MESMO id, então TikTok deduplica navegador + servidor.
//
// Sem TIKTOK_ACCESS_TOKEN configurado, os eventos ficam gravados como
// "aguardando_token" e são enviados quando o token for adicionado
// (envio imediato no próximo depósito ou via POST /api/admin/tiktok).
// ============================================================

const PIXEL_ID = process.env.TIKTOK_PIXEL_ID || 'DCBSNKRC77U56QARE7T0';
const API_URL = 'https://business-api.tiktok.com/open_api/v1.3/event/track/';

function textoLimpo(valor, max) {
  return String(valor || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

// Aceita { ttclid, ttp, utm_source, utm_medium, utm_campaign } vindo do
// navegador (query string da campanha + cookies do pixel) ou da sessão Stripe.
function normalizarAtribuicao(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    ttclid: textoLimpo(r.ttclid, 255),
    ttp: textoLimpo(r.ttp, 255),
    utm_source: textoLimpo(r.utm_source, 120),
    utm_medium: textoLimpo(r.utm_medium, 120),
    utm_campaign: textoLimpo(r.utm_campaign, 255)
  };
}

function hashEmail(email) {
  if (!email) return '';
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
}

// Grava o evento dentro da transação que credita o depósito.
// ON CONFLICT garante 1 evento por sessão mesmo com retorno + webhook.
async function registrarCompraTx(client, { userId, ttclid, ttp, sessionId, centavos }) {
  const eventId = 'purchase_' + sessionId;
  await client.query(
    `INSERT INTO tiktok_eventos
       (evento, event_id, user_id, session_id, valor_centavos, moeda, ttclid, ttp, status)
     VALUES ('Purchase', $1, $2, $3, $4, 'BRL', $5, $6, 'pendente')
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, userId, sessionId, Math.round(Number(centavos) || 0),
     textoLimpo(ttclid, 255) || null, textoLimpo(ttp, 255) || null]
  );
  return eventId;
}

function montarPayload(row) {
  const valor = Number(row.valor_centavos || 0) / 100;
  const evento = {
    event: row.evento || 'Purchase',
    event_time: Math.floor(new Date(row.created_at).getTime() / 1000),
    event_id: row.event_id,
    user: {
      email: hashEmail(row.email)
    },
    properties: {
      currency: row.moeda || 'BRL',
      value: valor,
      description: 'Depósito confirmado',
      contents: [{
        content_id: 'pontos',
        content_type: 'product',
        quantity: 1,
        price: valor
      }]
    }
  };
  if (row.ttclid) evento.user.ttclid = row.ttclid;
  if (row.ttp) evento.user.ttp = row.ttp;

  const payload = {
    event_source_id: PIXEL_ID,
    event_source: 'web',
    data: [evento]
  };
  if (process.env.TIKTOK_TEST_EVENT_CODE) {
    payload.test_event_code = process.env.TIKTOK_TEST_EVENT_CODE;
  }
  return payload;
}

async function marcarFalha(id, mensagem) {
  await pool.query(
    `UPDATE tiktok_eventos SET status = 'falha', erro = $2 WHERE id = $1`,
    [id, String(mensagem || 'erro desconhecido').slice(0, 500)]
  ).catch(() => {});
}

// Envia eventos pendentes (mais antigos primeiro). Nunca lança: marketing
// não pode derrubar webhook de pagamento.
async function enviarEventosPendentes(limite) {
  const token = process.env.TIKTOK_ACCESS_TOKEN || '';
  const qtd = Math.min(100, Math.max(1, parseInt(limite, 10) || 20));

  if (!token) {
    await pool.query(
      `UPDATE tiktok_eventos SET status = 'aguardando_token'
        WHERE status = 'pendente'`
    ).catch(() => {});
    const c = await pool.query(
      `SELECT COUNT(*)::int AS total FROM tiktok_eventos
        WHERE status IN ('pendente', 'aguardando_token', 'falha')`
    ).catch(() => ({ rows: [{ total: 0 }] }));
    return {
      configurado: false,
      enviados: 0,
      falhas: 0,
      aguardando: Number(c.rows[0].total) || 0
    };
  }

  const rows = await pool.query(
    `SELECT e.*, u.email
       FROM tiktok_eventos e
       JOIN usuarios u ON u.id = e.user_id
      WHERE e.status IN ('pendente', 'aguardando_token', 'falha')
      ORDER BY e.created_at ASC
      LIMIT $1`,
    [qtd]
  ).catch(() => ({ rows: [] }));

  let enviados = 0;
  let falhas = 0;

  for (const row of rows.rows) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Access-Token': token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(montarPayload(row)),
        signal: controller.signal
      });
      const texto = await resp.text();
      let json = null;
      try { json = texto ? JSON.parse(texto) : null; } catch (e) {}

      if (!resp.ok || (json && json.code !== 0)) {
        const cod = json && json.code !== undefined ? json.code : resp.status;
        const msg = (json && json.message) || texto || ('HTTP ' + resp.status);
        throw new Error('TikTok Events API erro ' + cod + ': ' + msg);
      }

      await pool.query(
        `UPDATE tiktok_eventos
            SET status = 'enviado', erro = NULL, sent_at = NOW()
          WHERE id = $1`,
        [row.id]
      );
      enviados++;
    } catch (e) {
      falhas++;
      await marcarFalha(row.id, e.message);
    } finally {
      clearTimeout(timer);
    }
  }

  return { configurado: true, enviados, falhas, aguardando: 0 };
}

module.exports = {
  PIXEL_ID,
  normalizarAtribuicao,
  hashEmail,
  registrarCompraTx,
  enviarEventosPendentes
};
