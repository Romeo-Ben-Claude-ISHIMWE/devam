// WhatsApp Cloud API (Meta) — sending + message log.
const crypto = require('crypto');
const { db, getSetting } = require('./db');

const GRAPH = 'https://graph.facebook.com/v21.0';

function isConfigured() {
  return getSetting('wa_enabled') === '1' && getSetting('wa_token') && getSetting('wa_phone_number_id');
}

function logMessage(phone, direction, body, sender = 'bot', status = '') {
  db.prepare('INSERT INTO wa_messages(phone,direction,body,sender,status) VALUES(?,?,?,?,?)').run(phone, direction, body, sender, status);
  db.prepare(`INSERT INTO wa_sessions(phone,updated_at) VALUES(?,datetime('now'))
    ON CONFLICT(phone) DO UPDATE SET updated_at=datetime('now')`).run(phone);
}

/**
 * Send a text message. With simulate=true (staff simulator) nothing leaves the server.
 * Returns the status string stored in the log.
 */
async function sendText(phone, body, { sender = 'bot', simulate = false } = {}) {
  let status = 'simulated';
  if (!simulate) {
    if (process.env.WA_DEMO === '1') status = 'delivered (demo)';
    else if (!isConfigured()) status = 'not sent: WhatsApp not connected';
    else {
      try {
        const res = await fetch(`${GRAPH}/${getSetting('wa_phone_number_id')}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${getSetting('wa_token')}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, type: 'text', text: { body, preview_url: false } }),
        });
        const json = await res.json().catch(() => ({}));
        status = res.ok ? 'sent' : `failed: ${json?.error?.message || res.status}`;
      } catch (e) {
        status = `failed: ${e.message}`;
      }
    }
  }
  logMessage(phone, 'out', body, sender, status);
  return status;
}

/**
 * Send a Meta-approved template (needed to message patients outside the 24-hour window).
 * `params` fill {{1}}, {{2}}… in the template body. `previewText` is what is stored in the inbox.
 */
async function sendTemplate(phone, name, lang, params, previewText, { sender = 'Auto' } = {}) {
  let status;
  if (process.env.WA_DEMO === '1') status = 'delivered (demo)';
  else if (!isConfigured()) status = 'not sent: WhatsApp not connected';
  else {
    try {
      const res = await fetch(`${GRAPH}/${getSetting('wa_phone_number_id')}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getSetting('wa_token')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: phone, type: 'template',
          template: { name, language: { code: lang }, components: [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t ?? '').slice(0, 300) })) }] } }),
      });
      const json = await res.json().catch(() => ({}));
      status = res.ok ? 'sent (template)' : `failed: ${json?.error?.message || res.status}`;
    } catch (e) { status = `failed: ${e.message}`; }
  }
  logMessage(phone, 'out', previewText, sender, status);
  return status;
}

function verifySignature(rawBody, header) {
  const secret = getSetting('wa_app_secret');
  if (!secret) return true; // signature check is optional until an app secret is saved
  if (!header || !rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(header)); } catch { return false; }
}

/** Extract incoming text messages from a Meta webhook payload. */
function parseWebhook(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const ch of entry.changes || []) {
      const v = ch.value || {};
      const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name || '']));
      for (const m of v.messages || []) {
        let text = '';
        if (m.type === 'text') text = m.text?.body || '';
        else if (m.type === 'interactive') text = m.interactive?.button_reply?.id || m.interactive?.list_reply?.id || '';
        else if (m.type === 'button') text = m.button?.text || '';
        else text = `[${m.type} message]`;
        out.push({ phone: m.from, name: names[m.from] || '', text, id: m.id });
      }
    }
  }
  return out;
}

module.exports = { sendTemplate, sendText, logMessage, verifySignature, parseWebhook, isConfigured };
