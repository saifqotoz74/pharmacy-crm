'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const SCHEMA = require('./schema');
const pbkdf2 = promisify(crypto.pbkdf2);

const ITER = 120000;
const SESSION_HOURS = 12;
const ROLES = ['admin', 'staff', 'viewer'];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);

// ---------- helpers ----------
const nowIso = () => new Date().toISOString();
function b64u(buf) { return Buffer.from(buf).toString('base64url'); }

async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const h = await pbkdf2(pw, salt, ITER, 32, 'sha256');
  return ['pbkdf2', ITER, salt.toString('base64'), h.toString('base64')].join('$');
}
async function checkPw(pw, stored) {
  const [kind, it, salt, hash] = String(stored).split('$');
  if (kind !== 'pbkdf2') return false;
  const h = await pbkdf2(pw, Buffer.from(salt, 'base64'), Number(it), 32, 'sha256');
  const a = Buffer.from(hash, 'base64');
  return a.length === h.length && crypto.timingSafeEqual(a, h);
}
function sign(secret, payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(secret, token) {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}

function str(v, name, { max = 200, required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(name + ' must be text');
  v = v.trim();
  if (required && !v) throw bad(name + ' is required');
  if (v.length > max) throw bad(name + ' is too long');
  return v;
}
function int(v, name, { min = 0, max = 1e9, required = true } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(name + ' is required'); return null; }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(name + ' is invalid');
  return n;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function date(v, name, required = true) {
  if (!v && !required) return '';
  if (typeof v !== 'string' || !DATE_RE.test(v) || isNaN(Date.parse(v + 'T00:00:00Z'))) throw bad(name + ' must be YYYY-MM-DD');
  return v;
}
function addMinutes(local, minutes) {
  const d = new Date(local + ':00Z');
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 16);
}
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // block spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(cols, rows) {
  return '\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}
const money = (c) => (c / 100).toFixed(2);

function need(user, roles) {
  if (!user) throw new HttpError(401, 'Sign in required');
  if (!roles.includes(user.role)) throw new HttpError(403, 'Your role cannot do this');
}

// ---------- app ----------
function createApp(db, { secret }) {
  if (!secret || secret.length < 16) throw new Error('SESSION_SECRET must be at least 16 characters');
  let ready = null;
  const init = () => (ready ||= (async () => { for (const s of SCHEMA) await db.query(s); })().catch((e) => { ready = null; throw e; }));

  async function audit(user, action, entity, entityId, detail = '') {
    try { await db.query('INSERT INTO audit(ts,user_id,action,entity,entity_id,detail) VALUES (?,?,?,?,?,?)', [nowIso(), user ? user.id : null, action, entity, entityId, detail]); } catch { /* audit must not break the request */ }
  }
  const one = async (sql, args) => (await db.query(sql, args)).rows[0] || null;

  async function authenticate(headers) {
    const h = headers.authorization || headers.Authorization || '';
    const m = /^Bearer (.+)$/.exec(h);
    if (!m) return null;
    const p = verify(secret, m[1]);
    if (!p) return null;
    const u = await one('SELECT id, username, name, role, active FROM users WHERE id = ?', [p.uid]);
    if (!u || !u.active) return null;
    return u;
  }
  const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active });
  const sessionFor = (u) => ({ token: sign(secret, { uid: u.id, exp: Date.now() + SESSION_HOURS * 3600e3 }), user: publicUser(u) });

  function validatePassword(pw) {
    if (typeof pw !== 'string' || pw.length < 8) throw bad('Password must be at least 8 characters');
    if (pw.length > 200) throw bad('Password is too long');
  }
  function validateUsername(u) {
    u = str(u, 'username', { required: true, max: 40 }).toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw bad('Username: 3 to 40 letters, numbers, dot, dash or underscore');
    return u;
  }

  const routes = [];
  const route = (method, pattern, roles, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn });

  // ----- public -----
  route('GET', '/health', null, async () => ({ ok: true }));
  route('GET', '/setup-status', null, async () => {
    const r = await one('SELECT COUNT(*) AS n FROM users');
    return { needs_setup: r.n === 0 };
  });
  route('POST', '/setup', null, async ({ body }) => {
    const name = str(body.name, 'name', { required: true, max: 80 });
    const username = validateUsername(body.username);
    validatePassword(body.password);
    const pw = await hashPw(body.password);
    const r = await db.query(
      "INSERT INTO users(username,name,role,pw,active,created_at) SELECT ?,?,'admin',?,1,? WHERE NOT EXISTS (SELECT 1 FROM users)",
      [username, name, pw, nowIso()]);
    if (!r.changes) throw new HttpError(409, 'Setup is already done');
    const u = await one('SELECT * FROM users WHERE username = ?', [username]);
    await audit(u, 'setup', 'user', u.id);
    return sessionFor(u);
  });
  route('POST', '/login', null, async ({ body }) => {
    const username = str(body.username, 'username', { required: true, max: 40 }).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const att = await one('SELECT * FROM login_attempts WHERE username = ?', [username]);
    if (att && att.locked_until && att.locked_until > nowIso()) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
    const u = await one('SELECT * FROM users WHERE username = ?', [username]);
    // run the hash even for unknown users so timing does not reveal them
    const ok = u ? await checkPw(password, u.pw) : (await checkPw(password, 'pbkdf2$1000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='), false);
    if (!ok || !u.active) {
      const fails = (att ? att.fails : 0) + 1;
      const lock = fails >= 5 ? new Date(Date.now() + 10 * 60e3).toISOString() : '';
      await db.query('INSERT INTO login_attempts(username,fails,locked_until) VALUES (?,?,?) ON CONFLICT(username) DO UPDATE SET fails=excluded.fails, locked_until=excluded.locked_until', [username, lock ? 0 : fails, lock]);
      throw new HttpError(401, 'Wrong username or password');
    }
    await db.query('DELETE FROM login_attempts WHERE username = ?', [username]);
    await audit(u, 'login', 'user', u.id);
    return sessionFor(u);
  });

  // ----- any signed in user -----
  const ALL = ROLES;
  route('GET', '/me', ALL, async ({ user }) => publicUser(user));
  route('POST', '/password', ALL, async ({ user, body }) => {
    validatePassword(body.new_password);
    const u = await one('SELECT * FROM users WHERE id = ?', [user.id]);
    if (!(await checkPw(String(body.current_password || ''), u.pw))) throw new HttpError(403, 'Current password is wrong');
    await db.query('UPDATE users SET pw = ? WHERE id = ?', [await hashPw(body.new_password), user.id]);
    await audit(user, 'password_change', 'user', user.id);
    return { ok: true };
  });

  // ----- users (admin) -----
  route('GET', '/users', ['admin'], async () => ({ users: (await db.query('SELECT id, username, name, role, active, created_at FROM users ORDER BY name')).rows }));
  route('POST', '/users', ['admin'], async ({ user, body }) => {
    const username = validateUsername(body.username);
    const name = str(body.name, 'name', { required: true, max: 80 });
    if (!ROLES.includes(body.role)) throw bad('role is invalid');
    validatePassword(body.password);
    try {
      const r = await db.query('INSERT INTO users(username,name,role,pw,active,created_at) VALUES (?,?,?,?,1,?)', [username, name, body.role, await hashPw(body.password), nowIso()]);
      await audit(user, 'create', 'user', r.lastId, username + ' as ' + body.role);
      return { id: r.lastId };
    } catch (e) { if (e.unique) throw new HttpError(409, 'That username is taken'); throw e; }
  });
  route('PATCH', '/users/:id', ['admin'], async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    const target = await one('SELECT * FROM users WHERE id = ?', [id]);
    if (!target) throw new HttpError(404, 'User not found');
    const sets = [], args = [];
    if (body.name !== undefined) { sets.push('name = ?'); args.push(str(body.name, 'name', { required: true, max: 80 })); }
    if (body.role !== undefined) { if (!ROLES.includes(body.role)) throw bad('role is invalid'); sets.push('role = ?'); args.push(body.role); }
    if (body.active !== undefined) { sets.push('active = ?'); args.push(body.active ? 1 : 0); }
    if (body.password !== undefined) { validatePassword(body.password); sets.push('pw = ?'); args.push(await hashPw(body.password)); }
    if (!sets.length) throw bad('Nothing to change');
    // never lock the clinic out: keep at least one active admin
    const demotes = (body.role !== undefined && body.role !== 'admin') || body.active === false || body.active === 0;
    if (target.role === 'admin' && target.active && demotes) {
      const r = await one("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND id <> ?", [id]);
      if (r.n === 0) throw new HttpError(409, 'There must be at least one active admin');
    }
    await db.query('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?', [...args, id]);
    await audit(user, 'update', 'user', id, Object.keys(body).filter((k) => k !== 'password').join(',') + (body.password ? ',password' : ''));
    return { ok: true };
  });


  // ----- customers -----
  const WRITE = ['admin', 'staff'];
  const todayUtc = () => new Date().toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
  const CHANNELS = ['call', 'whatsapp', 'sms', 'visit'];
  const OUTCOMES = ['reminded', 'refilled', 'no_answer', 'postponed', 'stopped'];
  const CUST_SQL = `SELECT c.*, (SELECT COUNT(*) FROM plans p WHERE p.customer_id=c.id AND p.status='active') AS active_plans,
    (SELECT MIN(p.next_due) FROM plans p WHERE p.customer_id=c.id AND p.status='active') AS next_due FROM customers c`;
  function custFields(b) {
    const phone = str(b.phone, 'phone', { required: true, max: 30 }).replace(/[\s-]/g, '');
    if (!/^\+?\d{6,15}$/.test(phone)) throw bad('Phone must be 6 to 15 digits');
    return { name: str(b.name, 'name', { required: true, max: 100 }), phone, notes: str(b.notes, 'notes', { max: 1000 }), consent: b.consent === false || b.consent === 0 || b.consent === '0' ? 0 : 1 };
  }
  route('GET', '/customers', ALL, async ({ query }) => {
    const where = [], args = [];
    const q = str(query.q || '', 'q', { max: 80 });
    if (q) { const like = '%' + q.replace(/[%_\\]/g, (c) => '\\' + c) + '%'; where.push("(c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM plans p WHERE p.customer_id=c.id AND p.medicine LIKE ? ESCAPE '\\'))"); args.push(like, like, like); }
    const r = await db.query(CUST_SQL + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY c.name LIMIT 300', args);
    return { customers: r.rows };
  });
  route('POST', '/customers', WRITE, async ({ user, body }) => {
    const f = custFields(body);
    try {
      const r = await db.query('INSERT INTO customers(name,phone,notes,consent,created_at,created_by) VALUES (?,?,?,?,?,?)', [f.name, f.phone, f.notes, f.consent, nowIso(), user.id]);
      await audit(user, 'create', 'customer', r.lastId);
      return { id: r.lastId };
    } catch (e) { if (e.unique) throw new HttpError(409, 'A customer with this phone number already exists'); throw e; }
  });
  route('GET', '/customers/:id', ALL, async ({ params }) => {
    const id = int(params.id, 'id', { min: 1 });
    const customer = await one(CUST_SQL + ' WHERE c.id = ?', [id]);
    if (!customer) throw new HttpError(404, 'Customer not found');
    const plans = (await db.query("SELECT * FROM plans WHERE customer_id = ? ORDER BY (status='stopped'), next_due", [id])).rows;
    const contacts = (await db.query('SELECT k.*, u.name AS by_name, p.medicine FROM contacts k LEFT JOIN users u ON u.id=k.user_id LEFT JOIN plans p ON p.id=k.plan_id WHERE k.customer_id = ? ORDER BY k.id DESC LIMIT 100', [id])).rows;
    return { customer, plans, contacts };
  });
  route('PATCH', '/customers/:id', WRITE, async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    const c = await one('SELECT * FROM customers WHERE id = ?', [id]);
    if (!c) throw new HttpError(404, 'Customer not found');
    const f = custFields({ name: body.name ?? c.name, phone: body.phone ?? c.phone, notes: body.notes ?? c.notes, consent: body.consent ?? c.consent });
    try { await db.query('UPDATE customers SET name=?, phone=?, notes=?, consent=? WHERE id=?', [f.name, f.phone, f.notes, f.consent, id]); }
    catch (e) { if (e.unique) throw new HttpError(409, 'A customer with this phone number already exists'); throw e; }
    await audit(user, 'update', 'customer', id, Object.keys(body).join(','));
    return { ok: true };
  });

  // ----- refill plans -----
  route('POST', '/customers/:id/plans', WRITE, async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    if (!(await one('SELECT 1 AS x FROM customers WHERE id = ?', [id]))) throw new HttpError(404, 'Customer not found');
    const medicine = str(body.medicine, 'medicine', { required: true, max: 120 });
    const days = int(body.interval_days, 'refill interval (days)', { min: 1, max: 365 });
    const nextDue = body.next_due ? date(body.next_due, 'next due') : addDays(todayUtc(), days);
    const r = await db.query('INSERT INTO plans(customer_id,medicine,interval_days,next_due,status,stop_reason,created_at) VALUES (?,?,?,?,?,?,?)', [id, medicine, days, nextDue, 'active', '', nowIso()]);
    await audit(user, 'create', 'plan', r.lastId, medicine);
    return { id: r.lastId };
  });
  route('PATCH', '/plans/:id', WRITE, async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    const p = await one('SELECT * FROM plans WHERE id = ?', [id]);
    if (!p) throw new HttpError(404, 'Plan not found');
    const sets = [], args = [];
    if (body.medicine !== undefined) { sets.push('medicine=?'); args.push(str(body.medicine, 'medicine', { required: true, max: 120 })); }
    if (body.interval_days !== undefined) { sets.push('interval_days=?'); args.push(int(body.interval_days, 'refill interval (days)', { min: 1, max: 365 })); }
    if (body.next_due !== undefined) { sets.push('next_due=?'); args.push(date(body.next_due, 'next due')); }
    if (body.status !== undefined) {
      if (!['active', 'stopped'].includes(body.status)) throw bad('status is invalid');
      const reason = str(body.stop_reason, 'reason', { max: 200 });
      if (body.status === 'stopped' && !reason) throw bad('Say why the plan was stopped');
      sets.push('status=?', 'stop_reason=?'); args.push(body.status, body.status === 'stopped' ? reason : '');
    }
    if (!sets.length) throw bad('Nothing to change');
    await db.query('UPDATE plans SET ' + sets.join(', ') + ' WHERE id = ?', [...args, id]);
    await audit(user, 'update', 'plan', id, Object.keys(body).join(','));
    return { ok: true };
  });
  // log a contact; outcome decides what happens to the plan
  route('POST', '/plans/:id/contact', WRITE, async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    const p = await one('SELECT p.*, c.consent FROM plans p JOIN customers c ON c.id=p.customer_id WHERE p.id = ?', [id]);
    if (!p) throw new HttpError(404, 'Plan not found');
    if (p.status !== 'active') throw new HttpError(409, 'This plan is stopped');
    if (!CHANNELS.includes(body.channel)) throw bad('channel is invalid');
    if (!OUTCOMES.includes(body.outcome)) throw bad('outcome is invalid');
    if (!p.consent && body.channel !== 'visit') throw new HttpError(409, 'This customer does not want reminders. Only in-person visits can be logged.');
    const note = str(body.note, 'note', { max: 500 });
    const today = todayUtc();
    let next = p.next_due;
    if (body.outcome === 'refilled') next = addDays(today, p.interval_days);
    else if (body.outcome === 'postponed') next = date(body.postpone_to, 'postpone to');
    else if (body.outcome === 'no_answer' || body.outcome === 'reminded') next = p.next_due; // stays due so it keeps showing
    if (body.outcome === 'postponed' && next <= today) throw bad('Pick a date after today');
    if (body.outcome === 'stopped') {
      if (!note) throw bad('Add a note saying why the plan stopped');
      await db.query("UPDATE plans SET status='stopped', stop_reason=? WHERE id=?", [note, id]);
    } else if (next !== p.next_due) await db.query('UPDATE plans SET next_due=? WHERE id=?', [next, id]);
    const r = await db.query('INSERT INTO contacts(customer_id,plan_id,channel,outcome,note,user_id,ts) VALUES (?,?,?,?,?,?,?)', [p.customer_id, id, body.channel, body.outcome, note, user.id, nowIso()]);
    await audit(user, 'contact', 'plan', id, body.outcome);
    return { id: r.lastId, next_due: next };
  });
  // refills due: overdue first. Customers who opted out are listed but flagged.
  route('GET', '/due', ALL, async ({ query }) => {
    const today = date(query.today || todayUtc(), 'today');
    const upto = addDays(today, Math.min(Math.max(Number(query.days || 0), 0), 30));
    const rows = (await db.query(`SELECT p.*, c.name AS customer_name, c.phone, c.consent,
      (SELECT MAX(k.ts) FROM contacts k WHERE k.plan_id=p.id) AS last_contact
      FROM plans p JOIN customers c ON c.id=p.customer_id WHERE p.status='active' AND p.next_due <= ? ORDER BY p.next_due, c.name LIMIT 300`, [upto])).rows;
    return { due: rows.map((r) => ({ ...r, overdue_days: Math.max(0, Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(r.next_due + 'T00:00:00Z')) / 86400e3)) })) };
  });

  // ----- dashboard, audit, export -----
  route('GET', '/dashboard', ALL, async ({ query }) => {
    const today = date(query.today || todayUtc(), 'today');
    const week = addDays(today, -7);
    const n = async (sql, args = []) => (await one(sql, args)).n;
    const overdue = await n("SELECT COUNT(*) AS n FROM plans WHERE status='active' AND next_due < ?", [today]);
    const dueToday = await n("SELECT COUNT(*) AS n FROM plans WHERE status='active' AND next_due = ?", [today]);
    const upcoming = await n("SELECT COUNT(*) AS n FROM plans WHERE status='active' AND next_due > ? AND next_due <= ?", [today, addDays(today, 7)]);
    const active = await n("SELECT COUNT(*) AS n FROM plans WHERE status='active'");
    const customers = await n('SELECT COUNT(*) AS n FROM customers');
    const refilled = await n("SELECT COUNT(*) AS n FROM contacts WHERE outcome='refilled' AND substr(ts,1,10) > ?", [week]);
    const contacted = await n("SELECT COUNT(*) AS n FROM contacts WHERE substr(ts,1,10) > ?", [week]);
    const stopped = await n("SELECT COUNT(*) AS n FROM plans WHERE status='stopped'");
    return { customers, active, overdue, due_today: dueToday, upcoming, refilled_7d: refilled, contacted_7d: contacted, stopped, retention: active + stopped ? Math.round((active / (active + stopped)) * 100) : null };
  });
  route('GET', '/audit', ['admin'], async () => ({ audit: (await db.query('SELECT a.*, u.username FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200')).rows }));
  const EXPORTS = {
    customers: { cols: ['id', 'name', 'phone', 'consent', 'notes', 'active_plans', 'next_due', 'created_at'], sql: CUST_SQL + ' ORDER BY c.id' },
    plans: { cols: ['id', 'customer_name', 'phone', 'medicine', 'interval_days', 'next_due', 'status', 'stop_reason'], sql: 'SELECT p.id, c.name AS customer_name, c.phone, p.medicine, p.interval_days, p.next_due, p.status, p.stop_reason FROM plans p JOIN customers c ON c.id=p.customer_id ORDER BY p.id' },
    contacts: { cols: ['id', 'ts', 'customer_name', 'medicine', 'channel', 'outcome', 'note', 'by_name'], sql: 'SELECT k.id, k.ts, c.name AS customer_name, p.medicine, k.channel, k.outcome, k.note, u.name AS by_name FROM contacts k JOIN customers c ON c.id=k.customer_id LEFT JOIN plans p ON p.id=k.plan_id LEFT JOIN users u ON u.id=k.user_id ORDER BY k.id' }
  };
  route('GET', '/export/:kind', ALL, async ({ user, params }) => {
    const e = EXPORTS[params.kind];
    if (!e) throw new HttpError(404, 'Unknown export');
    if (params.kind === 'contacts' && user.role === 'viewer') throw new HttpError(403, 'Your role cannot export the contact log');
    const rows = (await db.query(e.sql)).rows;
    await audit(user, 'export', params.kind, null, rows.length + ' rows');
    return { csv: toCsv(e.cols, rows), filename: 'pharmacy-crm-' + params.kind + '-' + todayUtc() + '.csv' };
  });

  // ----- dispatcher -----
  async function handle({ method, path, query = {}, headers = {}, body }) {
    try {
      await init();
      path = path.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.re.exec(path);
        if (!m) continue;
        let user = null;
        if (r.roles) { user = await authenticate(headers); need(user, r.roles); }
        if (method !== 'GET' && (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body))) body = {};
        const out = await r.fn({ user, params: m.groups || {}, query, body: body || {} });
        if (out && out.csv !== undefined) return { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="' + out.filename + '"' }, text: out.csv };
        return { status: 200, json: out };
      }
      return { status: 404, json: { error: 'Not found' } };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, json: { error: e.message } };
      console.error('server error', e && e.message);
      return { status: 500, json: { error: 'Server error' } };
    }
  }
  return { handle };
}

module.exports = { createApp, hashPw, checkPw, addMinutes, toCsv };
