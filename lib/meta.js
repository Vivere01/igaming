const crypto = require('crypto');
const { pool } = require('./db');

// ============================================================
//  META CONVERSIONS API (server-side)
// ============================================================
// O checkout hospedado da Stripe não roda o pixel do Meta (é página
// dela, não nossa). Então o Purchase server-side acontece AQUI, na
// confirmação do pagamento (retorno ou webhook) — com o mesmo
// event_id do evento do navegador ("purchase_<session_id>"), e o
// Meta deduplica os dois.
//
// Necessário (Vercel → Environment Variables):
//   META_PIXEL_ID   → ID do pixel (Events Manager)
//   META_CAPI_TOKEN → token de acesso do dataset (Settings →
//                     Conversions API → Generate access token)
// Sem token, os eventos ficam "aguardando_token" e são enviados
// quando a variável for adicionada (envio automático no próximo
// depósito ou via POST /api/admin/tiktok).
// ============================================================

const PIXEL_ID = process.env.META_PIXEL_ID || '';
const CAPI_URL = 'https://graph.facebook.com/v21.0';

function textoLimpo(valor, max) {
  return String(valor || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

// Aceita { fbclid, fbp, fbc, utm_* } vindo do navegador ou da metadata
// da sessão Stripe.
function normalizarAtribuicaoMeta(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    fbclid: textoLimpo(r.fbclid, 255),
    fbp: textoLimpo(r.fbp, 255),
    fbc: textoLimpo(r.fbc, 255),
    utm_source: textoLimpo(r.utm_source, 120),
    utm_medium: textoLimpo(r.utm_medium, 120),
    utm_campaign: textoLimpo(r.utm_campaign, 255)
  };
}

// Meta exige PII com hash SHA-256 (minúsculo, sem espaços).
function hashEmail(email) {
  if (!email) return '';
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
}

// Telefone já é guardado em E.164 sem '+' (ex.: 5511999999999) — o hash
// da Meta aceita exatamente esse formato (só dígitos, com código do país).
function hashTelefone(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (digitos.length < 10) return '';
  return crypto.createHash('sha256').update(digitos).digest('hex');
}

// Grava o evento dentro da transação que credita o depósito.
// ON CONFLICT garante 1 evento por sessão mesmo com retorno + webhook.
async function registrarCompraMetaTx(client, { userId, sessionId, centavos, fbclid, fbp, fbc }) {
  const eventId = 'purchase_' + sessionId;
  await client.query(
    `INSERT INTO meta_eventos
       (evento, event_id, user_id, session_id, valor_centavos, moeda, fbclid, fbp, fbc, status)
     VALUES ('Purchase', $1, $2, $3, $4, 'BRL', $5, $6, $7, 'pendente')
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, userId, sessionId, Math.round(Number(centavos) || 0),
     textoLimpo(fbclid, 255) || null, textoLimpo(fbp, 255) || null, textoLimpo(fbc, 255) || null]
  );
  return eventId;
}

// https://developers.facebook.com/docs/marketing-api/conversions-api/payloads
function montarPayloadMeta(row) {
  const valor = Number(row.valor_centavos || 0) / 100;
  const userData = {};
  const emailHash = hashEmail(row.email);
  if (emailHash) userData.em = [emailHash];
  const telHash = hashTelefone(row.telefone);
  if (telHash) userData.ph = [telHash];
  if (row.fbp) userData.fbp = row.fbp;
  if (row.fbc) userData.fbc = row.fbc;
  if (row.user_id) userData.external_id = [String(row.user_id)];

  const evento = {
    event_name: row.evento || 'Purchase',
    event_time: Math.floor(new Date(row.created_at).getTime() / 1000),
    event_id: row.event_id,
    action_source: 'website',
    user_data: userData,
    custom_data: {
      currency: row.moeda || 'BRL',
      value: valor,
      content_name: 'Depósito de pontos',
      content_type: 'product',
      contents: [{ id: 'pontos', quantity: 1, item_price: valor }]
    }
  };

  const payload = { data: [evento] };
  if (process.env.META_TEST_EVENT_CODE) {
    payload.test_event_code = process.env.META_TEST_EVENT_CODE;
  }
  return payload;
}

async function marcarFalha(id, mensagem) {
  await pool.query(
    `UPDATE meta_eventos SET status = 'falha', erro = $2 WHERE id = $1`,
    [id, String(mensagem || 'erro desconhecido').slice(0, 500)]
  ).catch(() => {});
}

// Envia eventos pendentes (mais antigos primeiro). Nunca lança: marketing
// não pode derrubar webhook de pagamento.
async function enviarEventosMetaPendentes(limite) {
  const token = process.env.META_CAPI_TOKEN || '';
  const pixelId = process.env.META_PIXEL_ID || PIXEL_ID;
  const qtd = Math.min(100, Math.max(1, parseInt(limite, 10) || 20));

  if (!token || !pixelId) {
    await pool.query(
      `UPDATE meta_eventos SET status = 'aguardando_token'
        WHERE status = 'pendente'`
    ).catch(() => {});
    const c = await pool.query(
      `SELECT COUNT(*)::int AS total FROM meta_eventos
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
    `SELECT e.*, u.email, u.telefone
       FROM meta_eventos e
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
      const resp = await fetch(`${CAPI_URL}/${pixelId}/events`, {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(montarPayloadMeta(row)),
        signal: controller.signal
      });
      const texto = await resp.text();
      let json = null;
      try { json = texto ? JSON.parse(texto) : null; } catch (e) {}

      // Graph API: erro vem como {error:{message,code}} com HTTP 4xx.
      if (!resp.ok || (json && json.error)) {
        const cod = json && json.error && json.error.code !== undefined ? json.error.code : resp.status;
        const msg = (json && json.error && json.error.message) || texto || ('HTTP ' + resp.status);
        throw new Error('Meta CAPI erro ' + cod + ': ' + msg);
      }

      await pool.query(
        `UPDATE meta_eventos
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
  normalizarAtribuicaoMeta,
  hashEmail,
  registrarCompraMetaTx,
  enviarEventosMetaPendentes
};
