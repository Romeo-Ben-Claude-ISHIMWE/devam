// Deva Medical Center — website, staff portal and WhatsApp booking assistant.
const path = require('path');
const fs = require('fs');
// Load .env if present (no extra dependency)
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const express = require('express');
const cookieParser = require('cookie-parser');
const { db, setSetting, getSetting } = require('./src/db');
const auth = require('./src/auth');
const wa = require('./src/whatsapp');
const bot = require('./src/bot');
const bcrypt = require('bcryptjs');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '60mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Allow WhatsApp settings to be provided via environment variables too
for (const [env, key] of [['WA_TOKEN', 'wa_token'], ['WA_PHONE_NUMBER_ID', 'wa_phone_number_id'], ['WA_VERIFY_TOKEN', 'wa_verify_token'], ['WA_APP_SECRET', 'wa_app_secret']]) {
  if (process.env[env] && !getSetting(key)) setSetting(key, process.env[env]);
}
if (process.env.WA_TOKEN && process.env.WA_PHONE_NUMBER_ID && getSetting('wa_enabled') !== '1') setSetting('wa_enabled', '1');

// ---------- Auth ----------
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: auth.TTL_HOURS * 3600e3, path: '/' };
app.post('/api/auth/login', (req, res, next) => {
  try {
    const { token, user } = auth.login(req.body.email || '', req.body.password || '');
    res.cookie(auth.COOKIE, token, cookieOpts).json({ user });
  } catch (e) { next(e); }
});
app.post('/api/auth/logout', (req, res) => {
  const t = req.cookies?.[auth.COOKIE];
  if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
  res.clearCookie(auth.COOKIE, { path: '/' }).json({ ok: true });
});
app.get('/api/auth/me', auth.authenticate, (req, res) => res.json({ user: req.user }));
app.post('/api/auth/password', auth.authenticate, (req, res) => {
  const { current, next: np } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  if (!bcrypt.compareSync(String(current || ''), u.password_hash)) return res.status(400).json({ error: 'Current password is incorrect.' });
  if (String(np || '').length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(bcrypt.hashSync(np, 10), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(u.id, req.token);
  res.json({ ok: true });
});

// ---------- APIs ----------
app.use('/api/public', require('./src/routes-public'));
app.use('/api/admin', require('./src/routes-admin'));

// ---------- WhatsApp webhook (Meta Cloud API) ----------
app.get('/webhook/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === getSetting('wa_verify_token')) return res.status(200).send(req.query['hub.challenge']);
  res.sendStatus(403);
});
app.post('/webhook/whatsapp', (req, res) => {
  if (!wa.verifySignature(req.rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(401);
  res.sendStatus(200); // acknowledge immediately; Meta retries slow webhooks
  if (getSetting('wa_enabled') !== '1') return;
  for (const m of wa.parseWebhook(req.body)) {
    bot.processIncoming(m.phone, m.text, { name: m.name }).catch((e) => console.error('WhatsApp processing error', e));
  }
});

// ---------- Static ----------
app.use('/uploads', express.static(process.env.UPLOAD_DIR || path.join(__dirname, 'uploads'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get(['/admin', '/admin/{*rest}'],(req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/health', (req, res) => res.json({ ok: true }));

// ---------- Errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => console.log(`Website running → http://localhost:${PORT}  (staff portal: /admin)`));
