// Session auth + permission checks.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, PERMISSIONS } = require('./db');

const COOKIE = 'cp_session';
const TTL_HOURS = Number(process.env.SESSION_HOURS || 12);

function publicUser(u) {
  const perms = u.role === 'superadmin' ? [...Object.keys(PERMISSIONS), 'users.manage'] : JSON.parse(u.permissions || '[]');
  return { id: u.id, name: u.name, email: u.email, role: u.role, permissions: perms, must_change_password: !!u.must_change_password, active: !!u.active, last_login: u.last_login, created_at: u.created_at };
}

const attempts = new Map();
function login(email, password) {
  const key = String(email).toLowerCase();
  const a = attempts.get(key) || { n: 0, until: 0 };
  if (a.until > Date.now()) { const e = new Error('Too many attempts. Try again in a few minutes.'); e.status = 429; throw e; }
  const u = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(key);
  if (!u || !u.active || !bcrypt.compareSync(String(password), u.password_hash)) {
    a.n += 1; if (a.n >= 5) { a.until = Date.now() + 5 * 60e3; a.n = 0; } attempts.set(key, a);
    const e = new Error(u && !u.active ? 'This account is disabled. Contact the super admin.' : 'Wrong email or password.'); e.status = 401; throw e;
  }
  attempts.delete(key);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,datetime('now','+${TTL_HOURS} hours'))`).run(token, u.id);
  db.prepare(`UPDATE users SET last_login=datetime('now') WHERE id=?`).run(u.id);
  db.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
  return { token, user: publicUser(u) };
}

function authenticate(req, res, next) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: 'Please sign in.' });
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at > datetime('now')`).get(token);
  if (!row || !row.active) return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  req.user = publicUser(row);
  req.token = token;
  next();
}

const can = (user, perm) => user.role === 'superadmin' || user.permissions.includes(perm);
const requirePerm = (...perms) => (req, res, next) =>
  perms.some((p) => can(req.user, p)) ? next() : res.status(403).json({ error: 'You do not have access to this. Ask the super admin to grant it.' });
const requireSuper = (req, res, next) => (req.user.role === 'superadmin' ? next() : res.status(403).json({ error: 'Only the super admin can do this.' }));

module.exports = { COOKIE, TTL_HOURS, login, authenticate, requirePerm, requireSuper, can, publicUser };
