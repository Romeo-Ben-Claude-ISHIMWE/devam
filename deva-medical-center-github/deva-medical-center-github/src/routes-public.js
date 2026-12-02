// Public website API — no login needed.
const express = require('express');
const { db, allSettings } = require('./db');
const core = require('./core');
const wa = require('./whatsapp');
const notify = require('./notify');

const r = express.Router();
const PUBLIC_KEYS = ['hospital_name', 'tagline', 'hero_title', 'hero_subtitle', 'about_title', 'about_text', 'phone', 'emergency_phone',
  'email', 'address', 'whatsapp_number', 'opening_hours', 'map_embed_url', 'currency', 'stat_patients', 'stat_doctors', 'stat_years',
  'stat_insurances', 'logo_light_url', 'logo_mark_url', 'about_motto', 'mission_text', 'vision_text', 'values_text', 'languages_text', 'facebook_url', 'instagram_url', 'linkedin_url', 'x_url', 'primary_color', 'accent_color', 'booking_window_days', 'logo_url'];

function publicDoctors() {
  const docs = db.prepare('SELECT id,name,title,specialty,bio,photo_url,years_exp,languages FROM doctors WHERE active=1 ORDER BY sort, name').all();
  const ds = db.prepare('SELECT doctor_id, service_id FROM doctor_services').all();
  const sch = db.prepare('SELECT doctor_id, weekday, start_time, end_time FROM schedules ORDER BY weekday, start_time').all();
  const today = core.todayStr();
  return docs.map((d) => {
    const next = core.availableDays(d.id, today, 14).find((x) => x.free > 0);
    return {
      ...d,
      service_ids: ds.filter((x) => x.doctor_id === d.id).map((x) => x.service_id),
      schedule: sch.filter((x) => x.doctor_id === d.id).map(({ weekday, start_time, end_time }) => ({ weekday, start_time, end_time })),
      next_available: next ? next.date : null,
      available_today: !!(next && next.date === today),
    };
  });
}

r.get('/site', (req, res) => {
  const s = allSettings();
  const settings = Object.fromEntries(PUBLIC_KEYS.map((k) => [k, s[k] ?? '']));
  settings.whatsapp_bot = s.wa_enabled === '1';
  res.json({
    settings,
    today: core.todayStr(),
    services: db.prepare('SELECT id,name,category,description,icon,price,duration_min,featured FROM services WHERE active=1 ORDER BY sort, name').all(),
    doctors: publicDoctors(),
    slides: db.prepare('SELECT id,kind,eyebrow,title,subtitle,media_url,icon,service_id,button_label,button_link FROM slides WHERE active=1 ORDER BY sort, id').all(),
    posts: db.prepare('SELECT id,title,slug,category,excerpt,cover_url,pinned,created_at FROM posts WHERE published=1 ORDER BY pinned DESC, created_at DESC LIMIT 12').all(),
  });
});

r.get('/posts/:slug', (req, res) => {
  const p = db.prepare('SELECT * FROM posts WHERE slug=? AND published=1').get(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Post not found' });
  res.json(p);
});

r.get('/availability', (req, res) => {
  const { doctor_id, date } = req.query;
  res.json({ date, slots: core.getSlots(Number(doctor_id), String(date), { includeTaken: true }) });
});

r.get('/availability/days', (req, res) => {
  const days = Math.min(31, Number(req.query.days) || 14);
  res.json(core.availableDays(Number(req.query.doctor_id), String(req.query.from || ''), days));
});

r.post('/bookings', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.website) return res.status(400).json({ error: 'Invalid submission' }); // honeypot
    const appt = core.createBooking({
      service_id: b.service_id, doctor_id: b.doctor_id, date: b.date, time: b.time, reason: b.reason || '',
      patient: { name: String(b.name || '').trim().slice(0, 100), phone: b.phone, email: b.email || '', dob: b.dob || '', gender: b.gender || '' },
      channel: 'web', byUser: 'Website',
    });
    const message = core.bookingMessage(appt);
    const whatsapp = await notify.bookingConfirmation(appt, { sender: 'Auto (website booking)' });
    res.json({ ok: true, message, whatsapp, phone: appt.patient_phone, appointment: trackView(appt) });
  } catch (e) { next(e); }
});

function trackView(a) {
  const events = db.prepare('SELECT status, note, at FROM appointment_events WHERE appointment_id=? ORDER BY id').all(a.id);
  return {
    ref: a.ref, status: a.status, status_label: core.STATUS_LABELS[a.status], date: a.date, time: a.time,
    patient_name: a.patient_name, patient_no: a.patient_no, service: a.service_name, fee: a.fee,
    doctor: a.doctor_name ? `${a.doctor_title} ${a.doctor_name}` : '', specialty: a.specialty, channel: a.channel,
    created_at: a.created_at, events,
    queue: queueInfo(a),
  };
}

function queueInfo(a) {
  if (a.date !== core.todayStr() || !['confirmed', 'checked_in'].includes(a.status)) return null;
  const ahead = db.prepare(`SELECT COUNT(*) c FROM appointments WHERE doctor_id=? AND date=? AND time<? AND status IN ('confirmed','checked_in','in_consultation')`)
    .get(a.doctor_id, a.date, a.time).c;
  return { ahead };
}

r.get('/track', (req, res) => {
  const a = core.getAppointmentByRef(req.query.ref);
  if (!a || a.patient_phone !== core.normalizePhone(req.query.phone)) return res.status(404).json({ error: 'No booking matches that reference and phone number.' });
  res.json(trackView(a));
});

r.post('/track/cancel', (req, res, next) => {
  try {
    const a = core.getAppointmentByRef(req.body.ref);
    if (!a || a.patient_phone !== core.normalizePhone(req.body.phone)) return res.status(404).json({ error: 'No booking matches that reference and phone number.' });
    if (!['pending', 'confirmed'].includes(a.status)) return res.status(400).json({ error: 'This booking can no longer be cancelled online. Please call reception.' });
    const upd = core.changeStatus(a.id, 'cancelled', { note: 'Cancelled by patient online', byUser: 'Website' });
    res.json(trackView(upd));
  } catch (e) { next(e); }
});

module.exports = r;
