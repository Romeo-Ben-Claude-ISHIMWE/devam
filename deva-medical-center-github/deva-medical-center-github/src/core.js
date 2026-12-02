// Core business logic shared by the website, staff portal and WhatsApp bot.
const crypto = require('crypto');
const { db, tx, getSetting, allSettings } = require('./db');

const STATUS_LABELS = {
  pending: 'Pending confirmation',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  in_consultation: 'With the doctor',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'Missed (no-show)',
};
const ACTIVE_STATUSES = ['pending', 'confirmed', 'checked_in', 'in_consultation'];

// ---------- Time helpers (all in the hospital's timezone) ----------
const tz = () => getSetting('timezone') || 'Africa/Kigali';
function todayStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function nowHM() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
}
const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const toHM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();
function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const isTime = (s) => /^\d{2}:\d{2}$/.test(s || '');
function prettyDate(date) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------- Phone ----------
function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  const cc = getSetting('country_code') || '';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0') && cc) d = cc + d.slice(1);
  else if (cc && d.length <= 9) d = cc + d;
  return d;
}

// ---------- Availability ----------
function doctorWindows(doctorId, date) {
  const ex = db.prepare('SELECT * FROM schedule_exceptions WHERE doctor_id=? AND date=? ORDER BY id DESC').all(doctorId, date);
  if (ex.find((e) => e.type === 'off')) return [];
  const custom = ex.filter((e) => e.type === 'custom' && e.start_time && e.end_time);
  if (custom.length) {
    const slot = db.prepare('SELECT slot_min FROM schedules WHERE doctor_id=? LIMIT 1').get(doctorId)?.slot_min || 30;
    return custom.map((c) => ({ start: c.start_time, end: c.end_time, slot }));
  }
  return db.prepare('SELECT start_time start, end_time end, slot_min slot FROM schedules WHERE doctor_id=? AND weekday=? ORDER BY start_time')
    .all(doctorId, weekday(date));
}

function getSlots(doctorId, date, { includeTaken = false } = {}) {
  if (!isDate(date)) return [];
  const doc = db.prepare('SELECT active FROM doctors WHERE id=?').get(doctorId);
  if (!doc || !doc.active) return [];
  const today = todayStr();
  if (date < today) return [];
  const maxDays = Number(getSetting('booking_window_days') || 30);
  if (date > addDays(today, maxDays)) return [];
  const taken = new Set(
    db.prepare(`SELECT time FROM appointments WHERE doctor_id=? AND date=? AND status NOT IN ('cancelled','no_show')`)
      .all(doctorId, date).map((r) => r.time)
  );
  const cutoff = date === today ? toMin(nowHM()) + 15 : -1;
  const slots = [];
  for (const w of doctorWindows(doctorId, date)) {
    const step = Math.max(5, Number(w.slot) || 30);
    for (let m = toMin(w.start); m + step <= toMin(w.end); m += step) {
      if (m < cutoff) continue; // already passed today
      const t = toHM(m);
      const free = !taken.has(t);
      if (free || includeTaken) slots.push(includeTaken ? { time: t, free } : t);
    }
  }
  return slots;
}

function availableDays(doctorId, from, days = 14) {
  const out = [];
  const start = isDate(from) && from > todayStr() ? from : todayStr();
  for (let i = 0; i < days; i++) {
    const d = addDays(start, i);
    out.push({ date: d, free: getSlots(doctorId, d).length });
  }
  return out;
}

// ---------- Patients ----------
function upsertPatient({ name, phone, email = '', dob = '', gender = '', address = '' }) {
  const p = normalizePhone(phone);
  if (p.length < 9) throw httpError(400, 'Please enter a valid phone number.');
  const existing = db.prepare('SELECT * FROM patients WHERE phone=?').get(p);
  if (existing) {
    db.prepare(`UPDATE patients SET name=COALESCE(NULLIF(?,''),name), email=COALESCE(NULLIF(?,''),email),
      dob=COALESCE(NULLIF(?,''),dob), gender=COALESCE(NULLIF(?,''),gender), address=COALESCE(NULLIF(?,''),address) WHERE id=?`)
      .run(name || '', email, dob, gender, address, existing.id);
    return db.prepare('SELECT * FROM patients WHERE id=?').get(existing.id);
  }
  if (!name) throw httpError(400, 'Please enter the patient name.');
  const id = db.prepare('INSERT INTO patients(name,phone,email,dob,gender,address) VALUES(?,?,?,?,?,?)')
    .run(name, p, email, dob, gender, address).lastInsertRowid;
  db.prepare('UPDATE patients SET patient_no=? WHERE id=?').run('P' + String(id).padStart(6, '0'), id);
  return db.prepare('SELECT * FROM patients WHERE id=?').get(id);
}

// ---------- Appointments ----------
function newRef() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let s = '';
    for (const b of crypto.randomBytes(6)) s += alphabet[b % alphabet.length];
    const ref = 'DMC-' + s;
    if (!db.prepare('SELECT 1 FROM appointments WHERE ref=?').get(ref)) return ref;
  }
}

const APPT_SELECT = `SELECT a.*, p.name patient_name, p.phone patient_phone, p.patient_no, p.email patient_email,
  d.name doctor_name, d.title doctor_title, d.specialty, s.name service_name, s.price service_price
  FROM appointments a JOIN patients p ON p.id=a.patient_id
  LEFT JOIN doctors d ON d.id=a.doctor_id LEFT JOIN services s ON s.id=a.service_id`;
const getAppointment = (id) => db.prepare(`${APPT_SELECT} WHERE a.id=?`).get(id);
const getAppointmentByRef = (ref) => db.prepare(`${APPT_SELECT} WHERE a.ref=?`).get(String(ref || '').trim().toUpperCase());

function createBooking({ service_id, doctor_id, date, time, patient, reason = '', channel = 'web', status, byUser = '', skipSlotCheck = false }) {
  service_id = Number(service_id); doctor_id = Number(doctor_id);
  const service = db.prepare('SELECT * FROM services WHERE id=? AND active=1').get(service_id);
  if (!service) throw httpError(400, 'Please choose a service.');
  const doctor = db.prepare('SELECT * FROM doctors WHERE id=? AND active=1').get(doctor_id);
  if (!doctor) throw httpError(400, 'Please choose a doctor.');
  if (!db.prepare('SELECT 1 FROM doctor_services WHERE doctor_id=? AND service_id=?').get(doctor_id, service_id))
    throw httpError(400, `${doctor.title} ${doctor.name} does not offer ${service.name}.`);
  if (!isDate(date) || !isTime(time)) throw httpError(400, 'Please choose a date and time.');
  if (!skipSlotCheck && !getSlots(doctor_id, date).includes(time))
    throw httpError(409, 'Sorry, that time was just taken or is no longer available. Please pick another slot.');

  return tx(() => {
    const p = upsertPatient(patient);
    const st = status || (getSetting('auto_confirm') === '1' ? 'confirmed' : 'pending');
    const ref = newRef();
    let id;
    try {
      id = db.prepare(`INSERT INTO appointments(ref,patient_id,doctor_id,service_id,date,time,status,channel,reason,fee)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(ref, p.id, doctor_id, service_id, date, time, st, channel, String(reason).slice(0, 500), service.price || 0).lastInsertRowid;
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw httpError(409, 'Sorry, that time was just taken. Please pick another slot.');
      throw e;
    }
    db.prepare('INSERT INTO appointment_events(appointment_id,status,note,by_user) VALUES(?,?,?,?)')
      .run(id, 'booked', `Booked via ${channel}`, byUser);
    if (st !== 'pending') db.prepare('INSERT INTO appointment_events(appointment_id,status,note,by_user) VALUES(?,?,?,?)').run(id, st, '', byUser || 'system');
    return getAppointment(id);
  });
}

function fillTemplate(tpl, appt) {
  const s = allSettings();
  const map = {
    name: appt.patient_name, ref: appt.ref, service: appt.service_name || '—',
    doctor: appt.doctor_name ? `${appt.doctor_title || ''} ${appt.doctor_name}`.trim() : '—',
    date: prettyDate(appt.date), time: appt.time, status: STATUS_LABELS[appt.status] || appt.status,
    hospital: s.hospital_name, phone: s.phone, address: s.address,
  };
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));
}
const bookingMessage = (appt) => fillTemplate(getSetting('booking_message'), appt);
const statusMessage = (appt) => fillTemplate(getSetting('status_message'), appt);

function changeStatus(id, status, { note = '', byUser = '' } = {}) {
  if (!STATUS_LABELS[status]) throw httpError(400, 'Unknown status');
  const a = getAppointment(id);
  if (!a) throw httpError(404, 'Appointment not found');
  if (a.status === status) return a;
  if (ACTIVE_STATUSES.includes(status) && ['cancelled', 'no_show'].includes(a.status)) {
    // re-activating: make sure the slot is still free
    const clash = db.prepare(`SELECT 1 FROM appointments WHERE doctor_id=? AND date=? AND time=? AND id<>? AND status NOT IN ('cancelled','no_show')`)
      .get(a.doctor_id, a.date, a.time, id);
    if (clash) throw httpError(409, 'That slot has been booked by someone else.');
  }
  db.prepare(`UPDATE appointments SET status=?, updated_at=datetime('now') WHERE id=?`).run(status, id);
  db.prepare('INSERT INTO appointment_events(appointment_id,status,note,by_user) VALUES(?,?,?,?)').run(id, status, note, byUser);
  return getAppointment(id);
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

module.exports = {
  STATUS_LABELS, ACTIVE_STATUSES, DAY_NAMES, todayStr, nowHM, addDays, isDate, isTime, prettyDate, weekday,
  normalizePhone, getSlots, availableDays, upsertPatient, createBooking, changeStatus, getAppointment,
  getAppointmentByRef, APPT_SELECT, bookingMessage, statusMessage, fillTemplate, httpError, toMin,
};
