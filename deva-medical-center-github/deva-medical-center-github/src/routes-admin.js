// Staff portal API (super admin, admins, receptionists). Every route requires a session.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, tx, audit, PERMISSIONS, ROLE_DEFAULTS, allSettings, setSetting, DEFAULT_SETTINGS, slugify } = require('./db');
const core = require('./core');
const wa = require('./whatsapp');
const bot = require('./bot');
const notify = require('./notify');
const { authenticate, requirePerm, requireSuper, publicUser } = require('./auth');

const r = express.Router();
r.use(authenticate);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' || v === 'on' ? 1 : 0);
const SECRET_KEYS = ['wa_token', 'wa_app_secret'];

// ---------- Meta ----------
r.get('/meta', (req, res) => res.json({ permissions: PERMISSIONS, role_defaults: ROLE_DEFAULTS, statuses: core.STATUS_LABELS, today: core.todayStr(), currency: allSettings().currency, hospital_name: allSettings().hospital_name, logo_url: allSettings().logo_url, logo_light_url: allSettings().logo_light_url, logo_mark_url: allSettings().logo_mark_url }));

// ---------- Dashboard ----------
r.get('/stats', requirePerm('dashboard.view'), (req, res) => {
  const date = core.isDate(req.query.date) ? req.query.date : core.todayStr();
  const byStatus = Object.fromEntries(Object.keys(core.STATUS_LABELS).map((k) => [k, 0]));
  db.prepare('SELECT status, COUNT(*) c FROM appointments WHERE date=? GROUP BY status').all(date).forEach((x) => (byStatus[x.status] = x.c));
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const week = [];
  for (let i = -6; i <= 0; i++) {
    const d = core.addDays(date, i);
    week.push({ date: d, count: db.prepare(`SELECT COUNT(*) c FROM appointments WHERE date=? AND status<>'cancelled'`).get(d).c });
  }
  const upcoming = [];
  for (let i = 1; i <= 7; i++) {
    const d = core.addDays(date, i);
    upcoming.push({ date: d, count: db.prepare(`SELECT COUNT(*) c FROM appointments WHERE date=? AND status NOT IN ('cancelled','no_show')`).get(d).c });
  }
  res.json({
    date, total, byStatus, week, upcoming,
    byChannel: db.prepare('SELECT channel, COUNT(*) c FROM appointments WHERE date=? GROUP BY channel').all(date),
    newPatients: db.prepare(`SELECT COUNT(*) c FROM patients WHERE date(created_at)=?`).get(date).c,
    totalPatients: db.prepare('SELECT COUNT(*) c FROM patients').get().c,
    revenue: db.prepare(`SELECT COALESCE(SUM(fee),0) v FROM appointments WHERE date=? AND status='completed'`).get(date).v,
    queue: db.prepare(`${core.APPT_SELECT} WHERE a.date=? AND a.status IN ('pending','confirmed','checked_in','in_consultation') ORDER BY a.time LIMIT 30`).all(date),
    doctorsToday: db.prepare(`SELECT d.id, d.title, d.name, d.specialty, COUNT(a.id) booked FROM doctors d
      LEFT JOIN appointments a ON a.doctor_id=d.id AND a.date=? AND a.status NOT IN ('cancelled','no_show')
      WHERE d.active=1 GROUP BY d.id ORDER BY booked DESC, d.sort`).all(date).map((d) => ({ ...d, free: core.getSlots(d.id, date).length })),
    waOpen: db.prepare('SELECT COUNT(*) c FROM wa_sessions WHERE handoff=1').get().c,
  });
});

// ---------- Appointments ----------
r.get('/appointments', requirePerm('bookings.view'), (req, res) => {
  const { date, from, to, status, doctor_id, q, channel } = req.query;
  const w = []; const p = [];
  if (core.isDate(date)) { w.push('a.date=?'); p.push(date); }
  if (core.isDate(from)) { w.push('a.date>=?'); p.push(from); }
  if (core.isDate(to)) { w.push('a.date<=?'); p.push(to); }
  if (status) { w.push('a.status=?'); p.push(status); }
  if (channel) { w.push('a.channel=?'); p.push(channel); }
  if (doctor_id) { w.push('a.doctor_id=?'); p.push(Number(doctor_id)); }
  if (q) { w.push('(p.name LIKE ? OR p.phone LIKE ? OR a.ref LIKE ? OR p.patient_no LIKE ?)'); const s = `%${q}%`; p.push(s, s, s, s); }
  const rows = db.prepare(`${core.APPT_SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY a.date DESC, a.time ASC LIMIT ?`)
    .all(...p, Math.min(1000, Number(req.query.limit) || 300));
  res.json(rows);
});

r.get('/appointments/:id', requirePerm('bookings.view'), (req, res) => {
  const a = core.getAppointment(Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'Not found' });
  a.events = db.prepare('SELECT * FROM appointment_events WHERE appointment_id=? ORDER BY id').all(a.id);
  res.json(a);
});

r.post('/appointments', requirePerm('bookings.manage'), wrap(async (req, res) => {
  const b = req.body;
  const appt = core.createBooking({
    service_id: b.service_id, doctor_id: b.doctor_id, date: b.date, time: b.time, reason: b.reason || '',
    patient: { name: b.name, phone: b.phone, email: b.email || '', dob: b.dob || '', gender: b.gender || '' },
    channel: b.channel || 'reception', status: b.status || 'confirmed', byUser: req.user.name, skipSlotCheck: bool(b.walk_in) === 1,
  });
  audit(req.user.name, 'appointment.create', `${appt.ref} for ${appt.patient_name}`);
  const message = core.bookingMessage(appt);
  const whatsapp = bool(b.notify) ? await notify.bookingConfirmation(appt, { sender: req.user.name, force: true }) : 'off';
  res.json({ ...appt, message, whatsapp });
}));

r.patch('/appointments/:id', requirePerm('bookings.manage'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  let a = core.getAppointment(id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  const b = req.body;
  let shouldNotify = false;
  const resched = (b.date && b.date !== a.date) || (b.time && b.time !== a.time) || (b.doctor_id && Number(b.doctor_id) !== a.doctor_id);
  if (resched) {
    const date = b.date || a.date, time = b.time || a.time, doc = Number(b.doctor_id || a.doctor_id);
    if (!bool(b.force) && !core.getSlots(doc, date).includes(time)) return res.status(409).json({ error: 'That slot is not available for this doctor.' });
    try {
      db.prepare(`UPDATE appointments SET date=?, time=?, doctor_id=?, updated_at=datetime('now') WHERE id=?`).run(date, time, doc, id);
    } catch { return res.status(409).json({ error: 'That slot is already booked.' }); }
    db.prepare('INSERT INTO appointment_events(appointment_id,status,note,by_user) VALUES(?,?,?,?)').run(id, 'rescheduled', `Moved to ${date} ${time}`, req.user.name);
    audit(req.user.name, 'appointment.reschedule', `${a.ref} → ${date} ${time}`);
    shouldNotify = true;
  }
  if (b.service_id && Number(b.service_id) !== a.service_id) {
    const fee = db.prepare('SELECT price FROM services WHERE id=?').get(Number(b.service_id))?.price || 0;
    db.prepare('UPDATE appointments SET service_id=?, fee=? WHERE id=?').run(Number(b.service_id), fee, id);
  }
  if (b.fee !== undefined && b.fee !== '') db.prepare('UPDATE appointments SET fee=? WHERE id=?').run(Number(b.fee) || 0, id);
  if (b.notes !== undefined) db.prepare('UPDATE appointments SET notes=? WHERE id=?').run(String(b.notes), id);
  if (b.status && b.status !== a.status) {
    core.changeStatus(id, b.status, { note: b.note || '', byUser: req.user.name });
    audit(req.user.name, 'appointment.status', `${a.ref}: ${a.status} → ${b.status}`);
    if (['confirmed', 'cancelled', 'no_show'].includes(b.status)) shouldNotify = true;
  }
  a = core.getAppointment(id);
  if (shouldNotify) await notify.statusUpdate(a, { sender: req.user.name });
  res.json(a);
}));

r.delete('/appointments/:id', requirePerm('bookings.manage'), (req, res) => {
  const a = core.getAppointment(Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM appointments WHERE id=?').run(a.id);
  audit(req.user.name, 'appointment.delete', a.ref);
  res.json({ ok: true });
});

r.get('/slots', requirePerm('bookings.view'), (req, res) =>
  res.json(core.getSlots(Number(req.query.doctor_id), String(req.query.date), { includeTaken: true })));

// ---------- Patients ----------
r.get('/patients', requirePerm('patients.view'), (req, res) => {
  const q = `%${req.query.q || ''}%`;
  res.json(db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM appointments a WHERE a.patient_id=p.id) visits,
    (SELECT MAX(date) FROM appointments a WHERE a.patient_id=p.id) last_visit
    FROM patients p WHERE p.name LIKE ? OR p.phone LIKE ? OR p.patient_no LIKE ? OR p.email LIKE ? ORDER BY p.id DESC LIMIT 500`).all(q, q, q, q));
});
r.get('/patients/:id', requirePerm('patients.view'), (req, res) => {
  const p = db.prepare('SELECT * FROM patients WHERE id=?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Not found' });
  p.appointments = db.prepare(`${core.APPT_SELECT} WHERE a.patient_id=? ORDER BY a.date DESC, a.time DESC`).all(p.id);
  res.json(p);
});
r.post('/patients', requirePerm('patients.manage'), wrap((req, res) => {
  const p = core.upsertPatient(req.body);
  if (req.body.notes !== undefined) db.prepare('UPDATE patients SET notes=? WHERE id=?').run(String(req.body.notes), p.id);
  audit(req.user.name, 'patient.save', `${p.patient_no} ${p.name}`);
  res.json(p);
}));
r.put('/patients/:id', requirePerm('patients.manage'), (req, res) => {
  const b = req.body; const id = Number(req.params.id);
  const phone = core.normalizePhone(b.phone);
  const clash = db.prepare('SELECT id FROM patients WHERE phone=? AND id<>?').get(phone, id);
  if (clash) return res.status(409).json({ error: 'Another patient already uses this phone number.' });
  db.prepare('UPDATE patients SET name=?, phone=?, email=?, dob=?, gender=?, address=?, notes=? WHERE id=?')
    .run(b.name, phone, b.email || '', b.dob || '', b.gender || '', b.address || '', b.notes || '', id);
  audit(req.user.name, 'patient.update', b.name);
  res.json(db.prepare('SELECT * FROM patients WHERE id=?').get(id));
});
r.delete('/patients/:id', requirePerm('patients.manage'), (req, res) => {
  const p = db.prepare('SELECT * FROM patients WHERE id=?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM patients WHERE id=?').run(p.id);
  audit(req.user.name, 'patient.delete', `${p.patient_no} ${p.name}`);
  res.json({ ok: true });
});

// ---------- Services ----------
r.get('/services', (req, res) => res.json(db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM doctor_services ds WHERE ds.service_id=s.id) doctors FROM services s ORDER BY sort, name`).all()));
function saveService(b, id) {
  const vals = [b.name, b.category || 'General', b.description || '', b.icon || 'stethoscope', Number(b.price) || 0, Number(b.duration_min) || 30, bool(b.featured), bool(b.active ?? 1), Number(b.sort) || 0];
  if (!b.name) throw core.httpError(400, 'Name is required');
  if (id) { db.prepare('UPDATE services SET name=?,category=?,description=?,icon=?,price=?,duration_min=?,featured=?,active=?,sort=? WHERE id=?').run(...vals, id); return id; }
  return db.prepare('INSERT INTO services(name,category,description,icon,price,duration_min,featured,active,sort) VALUES(?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid;
}
r.post('/services', requirePerm('services.manage'), wrap((req, res) => { const id = saveService(req.body); audit(req.user.name, 'service.create', req.body.name); res.json({ id }); }));
r.put('/services/:id', requirePerm('services.manage'), wrap((req, res) => { saveService(req.body, Number(req.params.id)); audit(req.user.name, 'service.update', req.body.name); res.json({ ok: true }); }));
r.delete('/services/:id', requirePerm('services.manage'), (req, res) => { const s = db.prepare('SELECT name FROM services WHERE id=?').get(Number(req.params.id)); db.prepare('DELETE FROM services WHERE id=?').run(Number(req.params.id)); audit(req.user.name, 'service.delete', s?.name); res.json({ ok: true }); });

// ---------- Doctors ----------
function doctorFull(d) {
  return {
    ...d,
    service_ids: db.prepare('SELECT service_id FROM doctor_services WHERE doctor_id=?').all(d.id).map((x) => x.service_id),
    schedule: db.prepare('SELECT weekday,start_time,end_time,slot_min FROM schedules WHERE doctor_id=? ORDER BY weekday,start_time').all(d.id),
  };
}
r.get('/doctors', (req, res) => res.json(db.prepare('SELECT * FROM doctors ORDER BY sort, name').all().map(doctorFull)));
function saveDoctor(b, id) {
  if (!b.name) throw core.httpError(400, 'Name is required');
  const vals = [b.name, b.title || 'Dr.', b.specialty || '', b.bio || '', b.photo_url || '', b.phone || '', b.email || '', Number(b.years_exp) || 0, b.languages || '', bool(b.active ?? 1), Number(b.sort) || 0];
  return tx(() => {
    if (id) db.prepare('UPDATE doctors SET name=?,title=?,specialty=?,bio=?,photo_url=?,phone=?,email=?,years_exp=?,languages=?,active=?,sort=? WHERE id=?').run(...vals, id);
    else id = db.prepare('INSERT INTO doctors(name,title,specialty,bio,photo_url,phone,email,years_exp,languages,active,sort) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid;
    if (Array.isArray(b.service_ids)) {
      db.prepare('DELETE FROM doctor_services WHERE doctor_id=?').run(id);
      b.service_ids.forEach((s) => db.prepare('INSERT OR IGNORE INTO doctor_services(doctor_id,service_id) VALUES(?,?)').run(id, Number(s)));
    }
    return id;
  });
}
r.post('/doctors', requirePerm('doctors.manage'), wrap((req, res) => { const id = saveDoctor(req.body); audit(req.user.name, 'doctor.create', req.body.name); res.json({ id }); }));
r.put('/doctors/:id', requirePerm('doctors.manage'), wrap((req, res) => { saveDoctor(req.body, Number(req.params.id)); audit(req.user.name, 'doctor.update', req.body.name); res.json({ ok: true }); }));
r.delete('/doctors/:id', requirePerm('doctors.manage'), (req, res) => { const d = db.prepare('SELECT name FROM doctors WHERE id=?').get(Number(req.params.id)); db.prepare('DELETE FROM doctors WHERE id=?').run(Number(req.params.id)); audit(req.user.name, 'doctor.delete', d?.name); res.json({ ok: true }); });

// ---------- Schedules ----------
r.put('/doctors/:id/schedule', requirePerm('schedules.manage'), wrap((req, res) => {
  const id = Number(req.params.id);
  const blocks = (req.body.blocks || []).filter((b) => core.isTime(b.start_time) && core.isTime(b.end_time) && b.start_time < b.end_time);
  tx(() => {
    db.prepare('DELETE FROM schedules WHERE doctor_id=?').run(id);
    blocks.forEach((b) => db.prepare('INSERT INTO schedules(doctor_id,weekday,start_time,end_time,slot_min) VALUES(?,?,?,?,?)')
      .run(id, Number(b.weekday), b.start_time, b.end_time, Math.max(5, Number(b.slot_min) || 30)));
  });
  const d = db.prepare('SELECT name FROM doctors WHERE id=?').get(id);
  audit(req.user.name, 'schedule.update', `${d?.name}: ${blocks.length} blocks`);
  res.json({ ok: true, blocks: blocks.length });
}));
r.get('/doctors/:id/exceptions', (req, res) => res.json(db.prepare('SELECT * FROM schedule_exceptions WHERE doctor_id=? AND date>=? ORDER BY date').all(Number(req.params.id), core.addDays(core.todayStr(), -30))));
r.post('/doctors/:id/exceptions', requirePerm('schedules.manage'), wrap((req, res) => {
  const b = req.body; const id = Number(req.params.id);
  if (!core.isDate(b.date)) throw core.httpError(400, 'Choose a date');
  const to = core.isDate(b.date_to) && b.date_to >= b.date ? b.date_to : b.date;
  let d = b.date, n = 0;
  while (d <= to && n < 90) {
    db.prepare('INSERT INTO schedule_exceptions(doctor_id,date,type,start_time,end_time,note) VALUES(?,?,?,?,?,?)')
      .run(id, d, b.type === 'custom' ? 'custom' : 'off', b.start_time || null, b.end_time || null, b.note || '');
    d = core.addDays(d, 1); n++;
  }
  const affected = db.prepare(`SELECT COUNT(*) c FROM appointments WHERE doctor_id=? AND date BETWEEN ? AND ? AND status IN ('pending','confirmed')`).get(id, b.date, to).c;
  audit(req.user.name, 'schedule.exception', `doctor ${id} ${b.type} ${b.date}..${to}`);
  res.json({ ok: true, days: n, affected_bookings: affected });
}));
r.delete('/exceptions/:id', requirePerm('schedules.manage'), (req, res) => { db.prepare('DELETE FROM schedule_exceptions WHERE id=?').run(Number(req.params.id)); res.json({ ok: true }); });

// ---------- Posts ----------
r.get('/posts', (req, res) => res.json(db.prepare('SELECT * FROM posts ORDER BY pinned DESC, created_at DESC').all()));
function savePost(b, id, user) {
  if (!b.title) throw core.httpError(400, 'Title is required');
  let slug = slugify(b.slug || b.title);
  if (db.prepare('SELECT 1 FROM posts WHERE slug=? AND id<>?').get(slug, id || 0)) slug += '-' + crypto.randomBytes(2).toString('hex');
  const vals = [b.title, slug, b.category || 'News', b.excerpt || '', b.body || '', b.cover_url || '', bool(b.published ?? 1), bool(b.pinned)];
  if (id) { db.prepare(`UPDATE posts SET title=?,slug=?,category=?,excerpt=?,body=?,cover_url=?,published=?,pinned=?,updated_at=datetime('now') WHERE id=?`).run(...vals, id); return id; }
  return db.prepare('INSERT INTO posts(title,slug,category,excerpt,body,cover_url,published,pinned,author) VALUES(?,?,?,?,?,?,?,?,?)').run(...vals, user).lastInsertRowid;
}
r.post('/posts', requirePerm('posts.manage'), wrap((req, res) => { const id = savePost(req.body, 0, req.user.name); audit(req.user.name, 'post.create', req.body.title); res.json({ id }); }));
r.put('/posts/:id', requirePerm('posts.manage'), wrap((req, res) => { savePost(req.body, Number(req.params.id)); audit(req.user.name, 'post.update', req.body.title); res.json({ ok: true }); }));
r.delete('/posts/:id', requirePerm('posts.manage'), (req, res) => { const p = db.prepare('SELECT title FROM posts WHERE id=?').get(Number(req.params.id)); db.prepare('DELETE FROM posts WHERE id=?').run(Number(req.params.id)); audit(req.user.name, 'post.delete', p?.title); res.json({ ok: true }); });

// ---------- Slideshow ----------
r.get('/slides', (req, res) => res.json(db.prepare('SELECT * FROM slides ORDER BY sort, id').all()));
function saveSlide(b, id) {
  const kind = ['art', 'photo', 'video'].includes(b.kind) ? b.kind : 'photo';
  if (kind === 'art' && !b.title) throw core.httpError(400, 'A text slide needs a headline');
  if (kind !== 'art' && !b.media_url) throw core.httpError(400, kind === 'video' ? 'Upload a video file or paste a video / YouTube link' : 'Upload a photo or paste an image link');
  const vals = [kind, b.eyebrow || '', b.title || '', b.subtitle || '', b.media_url || '', b.icon || 'plusSquare', b.service_id ? Number(b.service_id) : null, b.button_label || '', b.button_link || '', bool(b.active ?? 1), Number(b.sort) || 0];
  if (id) { db.prepare('UPDATE slides SET kind=?,eyebrow=?,title=?,subtitle=?,media_url=?,icon=?,service_id=?,button_label=?,button_link=?,active=?,sort=? WHERE id=?').run(...vals, id); return id; }
  return db.prepare('INSERT INTO slides(kind,eyebrow,title,subtitle,media_url,icon,service_id,button_label,button_link,active,sort) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(...vals).lastInsertRowid;
}
r.post('/slides', requirePerm('slides.manage'), wrap((req, res) => { const id = saveSlide(req.body); audit(req.user.name, 'slide.create', req.body.title); res.json({ id }); }));
r.put('/slides/:id', requirePerm('slides.manage'), wrap((req, res) => { saveSlide(req.body, Number(req.params.id)); audit(req.user.name, 'slide.update', req.body.title); res.json({ ok: true }); }));
r.post('/slides/order', requirePerm('slides.manage'), (req, res) => { (req.body.ids || []).forEach((id, i) => db.prepare('UPDATE slides SET sort=? WHERE id=?').run(i, Number(id))); res.json({ ok: true }); });
r.delete('/slides/:id', requirePerm('slides.manage'), (req, res) => { const s = db.prepare('SELECT title FROM slides WHERE id=?').get(Number(req.params.id)); db.prepare('DELETE FROM slides WHERE id=?').run(Number(req.params.id)); audit(req.user.name, 'slide.delete', s?.title); res.json({ ok: true }); });

// ---------- Settings ----------
r.get('/settings', requirePerm('settings.manage', 'whatsapp.manage'), (req, res) => {
  const s = allSettings();
  SECRET_KEYS.forEach((k) => (s[k] = s[k] ? '••••••••' + s[k].slice(-4) : ''));
  res.json(s);
});
r.put('/settings', requirePerm('settings.manage', 'whatsapp.manage'), (req, res) => {
  const canSite = req.user.role === 'superadmin' || req.user.permissions.includes('settings.manage');
  const canWa = req.user.role === 'superadmin' || req.user.permissions.includes('whatsapp.manage');
  const changed = [];
  for (const [k, v] of Object.entries(req.body || {})) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    const isWa = k.startsWith('wa_');
    if ((isWa && !canWa) || (!isWa && !canSite)) continue;
    if (SECRET_KEYS.includes(k) && String(v).startsWith('••••')) continue; // unchanged masked secret
    setSetting(k, v); changed.push(k);
  }
  audit(req.user.name, 'settings.update', changed.join(', '));
  res.json({ ok: true, changed });
});

// ---------- Users (super admin only) ----------
r.get('/users', requireSuper, (req, res) => res.json(db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser)));
r.post('/users', requireSuper, wrap((req, res) => {
  const b = req.body;
  if (!b.name || !b.email || !b.password) throw core.httpError(400, 'Name, email and password are required');
  if (String(b.password).length < 8) throw core.httpError(400, 'Password must be at least 8 characters');
  if (!['admin', 'receptionist', 'superadmin'].includes(b.role)) throw core.httpError(400, 'Invalid role');
  const perms = (Array.isArray(b.permissions) ? b.permissions : ROLE_DEFAULTS[b.role] || []).filter((p) => p in PERMISSIONS);
  try {
    const id = db.prepare('INSERT INTO users(name,email,password_hash,role,permissions,must_change_password) VALUES(?,?,?,?,?,1)')
      .run(b.name, String(b.email).toLowerCase(), bcrypt.hashSync(b.password, 10), b.role, JSON.stringify(perms)).lastInsertRowid;
    audit(req.user.name, 'user.create', `${b.email} (${b.role})`);
    res.json({ id });
  } catch { throw core.httpError(409, 'A user with this email already exists'); }
}));
r.put('/users/:id', requireSuper, wrap((req, res) => {
  const id = Number(req.params.id); const b = req.body;
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) throw core.httpError(404, 'Not found');
  if (id === req.user.id && (b.active === false || b.active === 0 || (b.role && b.role !== 'superadmin')))
    throw core.httpError(400, 'You cannot disable or demote your own super admin account.');
  const perms = Array.isArray(b.permissions) ? b.permissions.filter((p) => p in PERMISSIONS) : JSON.parse(u.permissions);
  db.prepare('UPDATE users SET name=?, email=?, role=?, permissions=?, active=? WHERE id=?')
    .run(b.name ?? u.name, String(b.email ?? u.email).toLowerCase(), b.role ?? u.role, JSON.stringify(perms), b.active === undefined ? u.active : bool(b.active), id);
  if (b.password) {
    if (String(b.password).length < 8) throw core.httpError(400, 'Password must be at least 8 characters');
    db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(bcrypt.hashSync(b.password, 10), id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  }
  if (b.active === false || b.active === 0) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  audit(req.user.name, 'user.update', `${u.email}${b.password ? ' (password reset)' : ''}`);
  res.json({ ok: true });
}));
r.delete('/users/:id', requireSuper, wrap((req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) throw core.httpError(400, 'You cannot delete your own account.');
  const u = db.prepare('SELECT email FROM users WHERE id=?').get(id);
  db.prepare('DELETE FROM users WHERE id=?').run(id);
  audit(req.user.name, 'user.delete', u?.email);
  res.json({ ok: true });
}));

// ---------- Reports ----------
r.get('/reports/daily', requirePerm('reports.view'), (req, res) => {
  const date = core.isDate(req.query.date) ? req.query.date : core.todayStr();
  const appts = db.prepare(`${core.APPT_SELECT} WHERE a.date=? ORDER BY a.time, d.name`).all(date);
  const byStatus = Object.fromEntries(Object.keys(core.STATUS_LABELS).map((k) => [k, 0]));
  appts.forEach((a) => byStatus[a.status]++);
  const group = (key, label) => {
    const m = {};
    appts.forEach((a) => {
      const k = a[key] || '—';
      m[k] ||= { name: label(a), total: 0, completed: 0, cancelled: 0, no_show: 0, active: 0, revenue: 0 };
      m[k].total++;
      if (a.status === 'completed') { m[k].completed++; m[k].revenue += a.fee || 0; }
      else if (a.status === 'cancelled') m[k].cancelled++;
      else if (a.status === 'no_show') m[k].no_show++;
      else m[k].active++;
    });
    return Object.values(m).sort((x, y) => y.total - x.total);
  };
  const s = allSettings();
  res.json({
    date, pretty_date: core.prettyDate(date), generated_at: new Date().toISOString(), generated_by: req.user.name,
    hospital: { name: s.hospital_name, address: s.address, phone: s.phone, email: s.email, logo_url: s.logo_url || '', logo_mark_url: s.logo_mark_url || '' }, currency: s.currency,
    totals: { appointments: appts.length, ...byStatus, revenue: appts.filter((a) => a.status === 'completed').reduce((t, a) => t + (a.fee || 0), 0),
      expected: appts.filter((a) => !['cancelled', 'no_show'].includes(a.status)).reduce((t, a) => t + (a.fee || 0), 0) },
    byDoctor: group('doctor_id', (a) => (a.doctor_name ? `${a.doctor_title} ${a.doctor_name}` : 'Unassigned')),
    byService: group('service_id', (a) => a.service_name || '—'),
    byChannel: group('channel', (a) => a.channel),
    newPatients: db.prepare(`SELECT * FROM patients WHERE date(created_at)=? ORDER BY id`).all(date),
    appointments: appts,
    statuses: core.STATUS_LABELS,
  });
});

// ---------- WhatsApp ----------
r.get('/whatsapp/status', requirePerm('whatsapp.manage'), (req, res) => {
  const s = allSettings();
  res.json({ connected: !!wa.isConfigured(), enabled: s.wa_enabled === '1', webhook_path: '/webhook/whatsapp', verify_token: s.wa_verify_token,
    sent_today: db.prepare(`SELECT COUNT(*) c FROM wa_messages WHERE direction='out' AND date(at)=date('now')`).get().c,
    received_today: db.prepare(`SELECT COUNT(*) c FROM wa_messages WHERE direction='in' AND date(at)=date('now')`).get().c,
    bookings_today: db.prepare(`SELECT COUNT(*) c FROM appointments WHERE channel='whatsapp' AND date(created_at)=date('now')`).get().c });
});
r.get('/whatsapp/conversations', requirePerm('whatsapp.manage'), (req, res) => {
  res.json(db.prepare(`SELECT s.*, (SELECT body FROM wa_messages m WHERE m.phone=s.phone ORDER BY id DESC LIMIT 1) last_body,
    (SELECT name FROM patients p WHERE p.phone=s.phone) patient_name FROM wa_sessions s ORDER BY s.handoff DESC, s.updated_at DESC LIMIT 200`).all());
});
r.get('/whatsapp/conversations/:phone', requirePerm('whatsapp.manage'), (req, res) => {
  const phone = req.params.phone;
  db.prepare('UPDATE wa_sessions SET unread=0 WHERE phone=?').run(phone);
  res.json({ session: db.prepare('SELECT * FROM wa_sessions WHERE phone=?').get(phone),
    messages: db.prepare('SELECT * FROM wa_messages WHERE phone=? ORDER BY id DESC LIMIT 200').all(phone).reverse() });
});
r.post('/whatsapp/send', requirePerm('whatsapp.manage'), wrap(async (req, res) => {
  const phone = core.normalizePhone(req.body.phone); const body = String(req.body.body || '').trim();
  if (!body) throw core.httpError(400, 'Message is empty');
  db.prepare(`INSERT INTO wa_sessions(phone) VALUES(?) ON CONFLICT(phone) DO NOTHING`).run(phone);
  db.prepare(`UPDATE wa_sessions SET handoff=1, state='human' WHERE phone=?`).run(phone);
  const status = await wa.sendText(phone, body, { sender: req.user.name, simulate: bool(req.body.simulate) === 1 });
  res.json({ status });
}));
r.post('/whatsapp/handoff', requirePerm('whatsapp.manage'), (req, res) => {
  const h = bool(req.body.handoff);
  db.prepare(`UPDATE wa_sessions SET handoff=?, state=? WHERE phone=?`).run(h, h ? 'human' : 'menu', req.body.phone);
  res.json({ ok: true });
});
r.post('/whatsapp/simulate', requirePerm('whatsapp.manage'), wrap(async (req, res) => {
  const out = await bot.processIncoming(req.body.phone || '250780000001', req.body.text, { name: req.body.name || 'Test Patient', simulate: true });
  res.json(out);
}));

// ---------- Database backup (super admin) ----------
r.get('/backup', requireSuper, (req, res, next) => {
  try {
    const file = path.join(require('os').tmpdir(), `deva-backup-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    audit(req.user.name, 'database.backup', 'Downloaded full database backup');
    res.download(file, `deva-database-${core.todayStr()}.db`, () => fs.unlink(file, () => {}));
  } catch (e) { next(e); }
});

// ---------- Audit ----------
r.get('/audit', requirePerm('audit.view'), (req, res) => res.json(db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 500').all()));

// ---------- Uploads (images for doctors, posts, logo) ----------
const UP_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UP_DIR, { recursive: true });
r.post('/upload', requirePerm('doctors.manage', 'posts.manage', 'settings.manage', 'slides.manage'), wrap((req, res) => {
  const m = String(req.body.data_url || '').match(/^data:(?:image|video)\/(png|jpe?g|webp|gif|mp4|webm);base64,(.+)$/);
  if (!m) throw core.httpError(400, 'Please upload a PNG, JPG, WEBP or GIF image, or an MP4 / WEBM video');
  if (process.env.INLINE_UPLOADS === '1') return res.json({ url: req.body.data_url }); // demo / no-disk mode
  const buf = Buffer.from(m[2], 'base64');
  const isVideo = /^(mp4|webm)$/.test(m[1]);
  if (buf.length > (isVideo ? 40 : 8) * 1024 * 1024) throw core.httpError(400, isVideo ? 'Video must be under 40 MB — compress it or use a YouTube link' : 'Image must be under 8 MB');
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${m[1].replace('jpeg', 'jpg')}`;
  fs.writeFileSync(path.join(UP_DIR, name), buf);
  res.json({ url: `/uploads/${name}` });
}));

module.exports = r;
