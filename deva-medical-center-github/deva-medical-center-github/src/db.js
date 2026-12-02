// Database layer — uses Node's built-in SQLite (Node 22.5+), no native build needed.
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

// Silence the one-time "experimental" warning from node:sqlite
const origEmit = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : origEmit.call(process, w, ...a));
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'hospital.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('superadmin','admin','receptionist')),
  permissions TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  description TEXT DEFAULT '',
  icon TEXT DEFAULT 'stethoscope',
  price REAL DEFAULT 0,
  duration_min INTEGER DEFAULT 30,
  featured INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  title TEXT DEFAULT 'Dr.',
  specialty TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  photo_url TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  years_exp INTEGER DEFAULT 0,
  languages TEXT DEFAULT '',
  active INTEGER DEFAULT 1,
  sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS doctor_services (
  doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY (doctor_id, service_id)
);
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  slot_min INTEGER NOT NULL DEFAULT 30
);
CREATE TABLE IF NOT EXISTS schedule_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('off','custom')),
  start_time TEXT,
  end_time TEXT,
  note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_no TEXT UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT DEFAULT '',
  dob TEXT DEFAULT '',
  gender TEXT DEFAULT '',
  address TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  channel TEXT NOT NULL DEFAULT 'web',
  reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  fee REAL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_slot ON appointments(doctor_id, date, time)
  WHERE status NOT IN ('cancelled','no_show');
CREATE INDEX IF NOT EXISTS ix_appt_date ON appointments(date);
CREATE TABLE IF NOT EXISTS appointment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT DEFAULT '',
  by_user TEXT DEFAULT '',
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT DEFAULT 'News',
  excerpt TEXT DEFAULT '',
  body TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  published INTEGER DEFAULT 1,
  pinned INTEGER DEFAULT 0,
  author TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS slides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'art' CHECK (kind IN ('art','photo','video')),
  title TEXT NOT NULL,
  subtitle TEXT DEFAULT '',
  eyebrow TEXT DEFAULT '',
  media_url TEXT DEFAULT '',
  icon TEXT DEFAULT 'plusSquare',
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  button_label TEXT DEFAULT '',
  button_link TEXT DEFAULT '',
  active INTEGER DEFAULT 1,
  sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS wa_sessions (
  phone TEXT PRIMARY KEY,
  name TEXT DEFAULT '',
  state TEXT DEFAULT 'menu',
  data TEXT DEFAULT '{}',
  handoff INTEGER DEFAULT 0,
  unread INTEGER DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS wa_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  body TEXT NOT NULL,
  sender TEXT DEFAULT 'bot',
  status TEXT DEFAULT '',
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_wa_phone ON wa_messages(phone, id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_name TEXT,
  action TEXT NOT NULL,
  detail TEXT DEFAULT '',
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// ---------- Permissions ----------
const PERMISSIONS = {
  'dashboard.view': 'View dashboard',
  'bookings.view': 'View appointments',
  'bookings.manage': 'Create / update / cancel appointments',
  'patients.view': 'View patients',
  'patients.manage': 'Add / edit / delete patients',
  'services.manage': 'Manage services',
  'doctors.manage': 'Manage doctors',
  'schedules.manage': 'Change doctor schedules',
  'posts.manage': 'Post news & announcements',
  'slides.manage': 'Manage front-page slideshow (photos & videos)',
  'settings.manage': 'Edit website & clinic information',
  'reports.view': 'View & print daily reports',
  'whatsapp.manage': 'WhatsApp inbox & settings',
  'audit.view': 'View activity log',
};
const ROLE_DEFAULTS = {
  admin: Object.keys(PERMISSIONS),
  receptionist: ['dashboard.view', 'bookings.view', 'bookings.manage', 'patients.view', 'patients.manage', 'reports.view', 'whatsapp.manage'],
};

// ---------- Settings ----------
const DEFAULT_SETTINGS = {
  hospital_name: 'Deva Medical Center',
  tagline: 'Your health, our mission.',
  hero_title: 'Specialist care in Nyarutarama, Kigali.',
  hero_subtitle: 'Pediatric cardiology, gynecology, internal medicine, dentistry and more under one roof. Book online or on WhatsApp in under a minute and follow your visit in real time.',
  about_title: 'A private specialized clinic in Kigali since 2015.',
  about_text: 'Deva Medical Center was founded in 2015 through a partnership between Canadian investors and doctors from Rwanda, Croatia and India. We provide outpatient care to local and international patients, guided by evidence-based medicine, teamwork and genuine care. Our team speaks Kinyarwanda, English, French, Swahili, Croatian and Afrikaans.',
  phone: '+250 788 333 111',
  emergency_phone: '912',
  email: '',
  address: 'KG 9 Ave, 519 Street No 6, Nyarutarama, Kigali, Rwanda',
  whatsapp_number: '250788333111',
  opening_hours: 'Mon–Sat 08:30–20:00 · Closed on Sunday',
  map_embed_url: '',
  currency: 'RWF',
  country_code: '250',
  timezone: 'Africa/Kigali',
  auto_confirm: '1',
  booking_window_days: '30',
  stat_patients: '50,000+',
  stat_doctors: '30+',
  stat_years: '10+',
  stat_insurances: '15+',
  about_motto: 'Until the world is healed.',
  mission_text: 'To become the first choice in healthcare for Rwandans and international residents, in Rwanda, across Africa and beyond.',
  vision_text: 'To be the healthcare provider our patients choose at every stage of their lives.',
  values_text: 'Caring for our patients | Every decision starts with the person in front of us.\nEvidence-based medicine | We treat according to current, proven medical practice.\nQuality service | Clear communication, short waits and careful follow-up.\nTeamwork | General practitioners and specialists work together on your care.',
  languages_text: 'Kinyarwanda, English, French, Swahili, Croatian, Afrikaans',
  facebook_url: 'https://www.facebook.com/devamedicalcenter',
  instagram_url: 'https://www.instagram.com/devamedicalcenter/',
  linkedin_url: 'https://www.linkedin.com/in/devamc/',
  x_url: 'https://x.com/DevaCenter',
  booking_message: 'Hello {name}, your appointment is booked ✅\n\nReference: {ref}\nService: {service}\nDoctor: {doctor}\nDate: {date} at {time}\nStatus: {status}\n\nPlease arrive 15 minutes early with your ID or insurance card. Track or cancel anytime with your reference number.\n— {hospital}',
  status_message: 'Hello {name}, your appointment {ref} with {doctor} on {date} at {time} is now: {status}.\n— {hospital}',
  wa_enabled: '0',
  wa_token: '',
  wa_phone_number_id: '',
  wa_verify_token: 'deva-verify',
  wa_app_secret: '',
  wa_notify_status: '1',
  wa_auto_booking: '1',
  wa_template_booking: '',
  wa_template_status: '',
  wa_template_lang: 'en',
  logo_url: 'img/deva-logo.png',
  logo_light_url: 'img/deva-logo-light.png',
  logo_mark_url: 'img/deva-mark.png',
  primary_color: '#0b8a4f',
  accent_color: '#1a7fd6',
};
const getSetting = (k) => {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k);
  return r ? r.value : DEFAULT_SETTINGS[k] ?? '';
};
const allSettings = () => {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
};
const setSetting = (k, v) =>
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v ?? ''));

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function audit(userName, action, detail = '') {
  db.prepare('INSERT INTO audit_log(user_name,action,detail) VALUES(?,?,?)').run(userName || 'system', action, String(detail).slice(0, 500));
}

// ---------- Seed ----------
function seed() {
  const hasUsers = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (!hasUsers) {
    const email = process.env.SUPERADMIN_EMAIL || 'superadmin@devamc.com';
    const pass = process.env.SUPERADMIN_PASSWORD || 'ChangeMe123!';
    // A password chosen in the hosting settings is kept; the built-in default must be changed at first sign-in.
    db.prepare('INSERT INTO users(name,email,password_hash,role,permissions,must_change_password) VALUES(?,?,?,?,?,?)')
      .run('Super Admin', email, bcrypt.hashSync(pass, 10), 'superadmin', JSON.stringify(Object.keys(PERMISSIONS)), process.env.SUPERADMIN_PASSWORD ? 0 : 1);
    if (process.env.SEED_DEMO !== '0') {
      db.prepare('INSERT INTO users(name,email,password_hash,role,permissions) VALUES(?,?,?,?,?)')
        .run('Grace Uwase', 'admin@devamc.com', bcrypt.hashSync('Admin123!', 10), 'admin', JSON.stringify(ROLE_DEFAULTS.admin));
      db.prepare('INSERT INTO users(name,email,password_hash,role,permissions) VALUES(?,?,?,?,?)')
        .run('Eric Mugisha', 'reception@devamc.com', bcrypt.hashSync('Reception123!', 10), 'receptionist', JSON.stringify(ROLE_DEFAULTS.receptionist));
    }
    console.log(`\n  Super admin created → ${email}${process.env.SUPERADMIN_PASSWORD ? ' (password from settings)' : ` / ${pass}  (you will be asked to change it)`}\n`);
  }

  if (db.prepare('SELECT COUNT(*) c FROM services').get().c || process.env.SEED_DEMO === '0') return;
  const services = [
    ['General Consultation', 'General practice', 'Everyday check-ups, diagnosis and treatment of common illnesses with a general practitioner, and referral to the right specialist when needed.', 'stethoscope', 0, 20, 1],
    ['Internal Medicine', 'Specialist', 'Adult medicine for long-term conditions such as diabetes and high blood pressure, infectious diseases and lung conditions.', 'activity', 0, 30, 1],
    ['Pediatrics', 'Specialist', 'Care for children from birth to their teens: vaccinations, growth checks, treatment of illness and practical advice for parents.', 'baby', 0, 30, 1],
    ['Pediatric Cardiology', 'Specialist', 'Diagnosis, treatment and follow-up of heart conditions in babies and children, including congenital heart disease.', 'heart', 0, 30, 1],
    ['Obstetrics & Gynecology', 'Specialist', 'Pregnancy follow-up, fertility support, gynecological examinations, reproductive health and gynecological oncology.', 'female', 0, 30, 1],
    ['Dentistry', 'Specialist', 'Dental check-ups and cleaning, fillings, whitening, implants and cosmetic dental treatment.', 'tooth', 0, 30, 1],
    ['Laboratory', 'Diagnostics', 'On-site laboratory for blood tests, urine analysis, microbiology and hormone tests.', 'flask', 0, 15, 0],
    ['Hair Transplantation', 'Beauty & Luxury', 'Permanent hair restoration using the FUE technique under local anesthesia, with a consultation and scalp analysis first. Most patients resume normal activities within days; new growth shows after 3–4 months and full density at 9–12 months.', 'sparkle', 0, 60, 1],
  ];
  const insS = db.prepare('INSERT INTO services(name,category,description,icon,price,duration_min,featured,sort) VALUES(?,?,?,?,?,?,?,?)');
  services.forEach((s, i) => insS.run(...s, i));

  // [name, title, specialty, bio, years, languages, service ids, [[weekdays], start, end, slot]...]
  const doctors = [
    ['Gaspard Ntazinda', 'Dr.', 'General Practitioner', 'First point of contact for adults and families, handling everyday health concerns and coordinating referrals to our specialists.', [1], [[[1, 2, 3, 5], '09:00', '18:00', 20], [[4], '09:00', '17:00', 20]]],
    ['Aimé Niyonsaba', 'Dr.', 'Internist & Infectious Diseases Specialist', 'Internal medicine specialist focused on infectious diseases and the long-term management of chronic conditions.', [2], [[[1, 2, 3, 4, 5], '18:00', '20:00', 20], [[6], '10:00', '19:00', 20]]],
    ['Kabwa Yuma Agneau', 'Dr.', 'Internist – Pulmonologist', 'Internal medicine specialist with a focus on the lungs and breathing conditions such as asthma and chronic cough.', [2], [[[3, 5], '08:00', '17:00', 30]]],
    ['Joseph Mucumbitsi', 'Prof. Dr.', 'Pediatric Cardiologist', 'A pioneer of pediatric cardiology in Rwanda, caring for children with heart conditions and supporting their families.', [4, 3], [[[1, 2, 3, 4, 5, 6], '10:30', '14:30', 30]]],
    ['Odile Murekatete', 'Dr.', 'Gynecologist-Obstetrician & Gynecological Oncologist', 'Women’s health specialist covering pregnancy, gynecology and the diagnosis and treatment of gynecological cancers.', [5], [[[3, 6], '09:00', '18:00', 30], [[5], '13:00', '18:00', 30]]],
    ['Alice Igiraneza', 'Dr.', 'Gynecologist-Obstetrician', 'Supports women through pregnancy, family planning and routine gynecological care.', [5], [[[2, 4], '09:00', '18:00', 30]]],
    ['Diomède Ntasumbumuyange', 'Prof. Dr.', 'Gynecologist', 'Senior gynecologist. Consultations by appointment — please call or message reception to arrange a time.', [5], []],
    ['Lalita Rohilla', 'Dr.', 'Dental Specialist', 'Dental specialist offering preventive, restorative and cosmetic dental care.', [6], [[[1, 2, 3, 4, 5, 6], '08:30', '17:30', 30]]],
    ['Dheeraj Rohilla', 'Dr.', 'Dental Surgeon', 'Dental surgeon for extractions, implants and other surgical dental procedures.', [6], [[[1, 2, 3, 4], '08:30', '13:00', 30]]],
    ['Benoît Nyirinkwaya', 'Dr.', 'Dental Surgeon', 'Dental surgeon providing check-ups, treatment and oral surgery for adults and children.', [6], [[[1, 2, 3, 4, 5, 6], '08:00', '17:30', 30]]],
  ];
  const insD = db.prepare('INSERT INTO doctors(name,title,specialty,bio,years_exp,languages,sort) VALUES(?,?,?,?,?,?,?)');
  const insDS = db.prepare('INSERT INTO doctor_services(doctor_id,service_id) VALUES(?,?)');
  const insSch = db.prepare('INSERT INTO schedules(doctor_id,weekday,start_time,end_time,slot_min) VALUES(?,?,?,?,?)');
  doctors.forEach(([name, title, spec, bio, svc, blocks], i) => {
    const id = insD.run(name, title, spec, bio, 0, '', i).lastInsertRowid;
    svc.forEach((sid) => insDS.run(id, sid));
    blocks.forEach(([days, s, e, slot]) => days.forEach((wd) => insSch.run(id, wd, s, e, slot)));
  });

  const sid = (name) => db.prepare('SELECT id FROM services WHERE name=?').get(name)?.id ?? null;
  const slides = [
    ['art', 'Welcome to Deva', 'Specialist care in Nyarutarama, Kigali.', 'Pediatric cardiology, women\u2019s health, internal medicine and dentistry in one calm, modern clinic. Book online or on WhatsApp in under a minute.', 'logo', null, 'Book an appointment', '#book'],
    ['art', 'Pediatric cardiology', 'Children\u2019s heart care, led by a national pioneer.', 'Prof. Dr. Joseph Mucumbitsi sees children with heart conditions Monday to Saturday, from first diagnosis to long-term follow-up.', 'heart', sid('Pediatric Cardiology'), 'Book pediatric cardiology', '#book'],
    ['art', 'Women\u2019s health', 'Gynecology & obstetrics at every stage.', 'Pregnancy follow-up, fertility support, routine gynecology and gynecological oncology with three specialists.', 'female', sid('Obstetrics & Gynecology'), 'Book a gynecologist', '#book'],
    ['art', 'After-work consultations', 'See an internist in the evening.', 'Internal medicine consultations every weekday from 18:00 to 20:00, and all day Saturday.', 'activity', sid('Internal Medicine'), 'Book an evening slot', '#book'],
    ['art', 'Beauty & Luxury', 'Natural, permanent hair restoration.', 'FUE hair transplantation under local anesthesia, starting with a full scalp analysis. Back to routine within days.', 'sparkle', sid('Hair Transplantation'), 'Ask us on WhatsApp', '#whatsapp'],
  ];
  const insSl = db.prepare('INSERT INTO slides(kind,eyebrow,title,subtitle,icon,service_id,button_label,button_link,sort) VALUES(?,?,?,?,?,?,?,?,?)');
  slides.forEach((s, i) => insSl.run(...s, i));
  db.prepare('INSERT INTO slides(kind,eyebrow,title,subtitle,media_url,icon,service_id,button_label,button_link,sort) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('video', 'Dentistry at Deva', 'Gentle, modern dental care.', 'Check-ups, cleaning, fillings, whitening and implants with our dental team, Monday to Saturday from 08:00.', 'media/deva-dentistry.mp4', 'tooth', sid('Dentistry'), 'Book a dental visit', '#book', -1);

  const posts = [
    ['Hair transplantation now available at Deva', 'Announcement', 'Permanent hair restoration with the FUE technique, starting with a free-of-guesswork scalp analysis.', 'Our Beauty & Luxury unit offers hair transplantation using Follicular Unit Extraction (FUE). Healthy follicles are taken one by one from the back or sides of the scalp and placed where hair is thinning, so the result grows and looks natural.\n\nEvery treatment starts with a consultation and scalp analysis to check the extent of hair loss and the density of the donor area. The procedure is done under local anesthesia, and most people are back to normal activities within a few days. New hair usually appears after 3–4 months, with full density at 9–12 months. Supporting treatments such as PRP are also available.\n\nCall or WhatsApp us to book a consultation.', 1],
    ['Hepatitis C: signs to watch for', 'Health tip', 'Hepatitis C often stays silent for years. Here are the signs that should prompt a test.', 'Hepatitis C is a virus that infects the liver. Many people have no symptoms for a long time, which is why testing matters.\n\nWhen symptoms appear they can include tiredness, loss of appetite, nausea, yellowing of the skin or eyes (jaundice), dark urine and discomfort under the right ribs.\n\nThe good news: modern treatment cures most people. If you have any of these signs, or think you may have been exposed, book a consultation with one of our internists for a simple blood test.', 0],
    ['Simple habits for healthy teeth and gums', 'Health tip', 'Brushing, flossing and regular check-ups prevent most dental problems.', 'Brush twice a day for two minutes with fluoride toothpaste, and clean between your teeth daily.\n\nBleeding gums are often the first sign of gum disease — do not ignore them. Bad breath that does not go away can come from gum problems, dry mouth or tooth decay.\n\nLimit sugary drinks and snacks between meals, and see a dentist for a check-up and cleaning every six months. Our dental team is available Monday to Saturday.', 0],
    ['Communicable vs. infectious diseases: what is the difference?', 'Health tip', 'All communicable diseases are infectious, but not every infection spreads from person to person.', 'An infectious disease is caused by a germ such as a virus, bacterium, fungus or parasite. A communicable disease is an infectious disease that can pass from one person to another — for example the flu or tuberculosis.\n\nSome infections are not passed between people: tetanus comes from bacteria in soil, and malaria needs a mosquito to spread.\n\nHand washing, vaccination and early treatment protect you and the people around you. Regular check-ups help catch problems early.', 0],
  ];
  const insP = db.prepare('INSERT INTO posts(title,slug,category,excerpt,body,pinned,author) VALUES(?,?,?,?,?,?,?)');
  posts.forEach((p) => insP.run(p[0], slugify(p[0]), p[1], p[2], p[3], p[4], 'Deva Medical Center'));
}

function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 80) || 'post';
}

seed();

module.exports = { db, tx, audit, PERMISSIONS, ROLE_DEFAULTS, DEFAULT_SETTINGS, getSetting, allSettings, setSetting, slugify };
