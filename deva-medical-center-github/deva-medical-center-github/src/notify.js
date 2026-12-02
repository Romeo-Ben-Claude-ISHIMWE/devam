// Automatic WhatsApp notifications to patients (booking confirmation, status changes).
//
// WhatsApp only allows free-form text to a patient who wrote to the clinic in the last 24 hours.
// Patients who book on the website usually have not, so confirmations use a Meta-approved
// *template* when one is configured, and fall back to plain text inside the 24-hour window.
const { db, getSetting, allSettings } = require('./db');
const core = require('./core');
const wa = require('./whatsapp');

const docName = (a) => (a.doctor_name ? `${a.doctor_title || ''} ${a.doctor_name}`.trim() : '—');
const params = (a) => [a.patient_name, a.ref, a.service_name || '—', docName(a), core.prettyDate(a.date), a.time];

function insideWindow(phone) {
  const r = db.prepare(`SELECT 1 FROM wa_messages WHERE phone=? AND direction='in' AND at > datetime('now','-23 hours') LIMIT 1`).get(phone);
  return !!r;
}

async function send(appt, { kind = 'booking', sender = 'Auto' } = {}) {
  const s = allSettings();
  const text = kind === 'booking' ? core.bookingMessage(appt) : core.statusMessage(appt);
  const phone = appt.patient_phone;
  const template = kind === 'booking' ? s.wa_template_booking : s.wa_template_status;
  const tParams = kind === 'booking' ? params(appt) : [appt.patient_name, appt.ref, docName(appt), core.prettyDate(appt.date), appt.time, core.STATUS_LABELS[appt.status]];
  if (template && !insideWindow(phone)) {
    return wa.sendTemplate(phone, template, s.wa_template_lang || 'en', tParams, text, { sender });
  }
  return wa.sendText(phone, text, { sender });
}

/** Booking confirmation — sent automatically when "auto confirmation" is on. Returns the delivery status. */
async function bookingConfirmation(appt, { sender = 'Auto', force = false } = {}) {
  if (!force && getSetting('wa_auto_booking') !== '1') return 'off';
  try { return await send(appt, { kind: 'booking', sender }); } catch (e) { console.error('WhatsApp confirmation failed', e); return 'failed'; }
}

async function statusUpdate(appt, { sender = 'Auto' } = {}) {
  if (getSetting('wa_notify_status') !== '1') return 'off';
  try { return await send(appt, { kind: 'status', sender }); } catch (e) { return 'failed'; }
}

module.exports = { bookingConfirmation, statusUpdate };
