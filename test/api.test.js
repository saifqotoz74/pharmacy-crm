'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../lib/app');
const { createSqlite } = require('../lib/db-sqlite');

async function setup() {
  const app = createApp(createSqlite(':memory:'), { secret: 'test-secret-test-secret' });
  const call = async (method, path, body, token, query) => {
    const r = await app.handle({ method, path, body, query: query || {}, headers: token ? { authorization: 'Bearer ' + token } : {} });
    return { status: r.status, body: r.json, text: r.text, headers: r.headers };
  };
  const admin = (await call('POST', '/api/setup', { name: 'Admin', username: 'admin', password: 'admin-pass-1' })).body.token;
  const mk = async (username, role) => {
    const r = await call('POST', '/api/users', { username, name: username, role, password: 'password-' + username }, admin);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { id: r.body.id, token: (await call('POST', '/api/login', { username, password: 'password-' + username })).body.token };
  };
  return { call, admin, s: await mk('mona', 'staff'), v: await mk('viewer1', 'viewer') };
}
const day = (n) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
const cust = (o) => Object.assign({ name: 'Hoda Said', phone: '0100 111 2222', notes: 'Prefers WhatsApp' }, o);
async function withPlan(ctx, o, p) {
  const c = await ctx.call('POST', '/api/customers', cust(o), ctx.s.token); assert.equal(c.status, 200, JSON.stringify(c.body));
  const pl = await ctx.call('POST', `/api/customers/${c.body.id}/plans`, Object.assign({ medicine: 'Metformin 500', interval_days: 30, next_due: day(0) }, p), ctx.s.token);
  assert.equal(pl.status, 200, JSON.stringify(pl.body));
  return { cid: c.body.id, pid: pl.body.id };
}

test('setup, login, lockout, auth required', async () => {
  const { call } = await setup();
  assert.equal((await call('GET', '/api/customers')).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'bad' + i })).status, 401);
  assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'admin-pass-1' })).status, 429);
});

test('customers: staff create, viewer reads only, phone unique and validated', async () => {
  const ctx = await setup();
  assert.equal((await ctx.call('POST', '/api/customers', cust(), ctx.s.token)).status, 200);
  assert.equal((await ctx.call('POST', '/api/customers', cust({ name: 'Other' }), ctx.s.token)).status, 409);
  assert.equal((await ctx.call('POST', '/api/customers', cust({ phone: '0100-111-2222' }), ctx.s.token)).status, 409);
  assert.equal((await ctx.call('POST', '/api/customers', cust({ phone: '0100 999 8888' }), ctx.v.token)).status, 403);
  assert.equal((await ctx.call('POST', '/api/customers', cust({ phone: 'abc' }), ctx.s.token)).status, 400);
  assert.equal((await ctx.call('POST', '/api/customers', cust({ name: '', phone: '0100 555 6666' }), ctx.s.token)).status, 400);
  const list = (await ctx.call('GET', '/api/customers', null, ctx.v.token)).body.customers;
  assert.equal(list.length, 1); assert.equal(list[0].phone, '01001112222');
  const second = (await ctx.call('POST', '/api/customers', cust({ name: 'B', phone: '0111 000 0000' }), ctx.s.token)).body.id;
  assert.equal((await ctx.call('PATCH', '/api/customers/' + second, { phone: '0100 111 2222' }, ctx.s.token)).status, 409);
});

test('plans: interval and date are validated, search finds by medicine', async () => {
  const ctx = await setup();
  const c = (await ctx.call('POST', '/api/customers', cust(), ctx.s.token)).body.id;
  const add = (b) => ctx.call('POST', `/api/customers/${c}/plans`, b, ctx.s.token);
  assert.equal((await add({ medicine: 'X', interval_days: 0 })).status, 400);
  assert.equal((await add({ medicine: 'X', interval_days: 400 })).status, 400);
  assert.equal((await add({ medicine: '', interval_days: 30 })).status, 400);
  assert.equal((await add({ medicine: 'X', interval_days: 30, next_due: '2026-13-45' })).status, 400);
  const ok = await add({ medicine: 'Insulin glargine', interval_days: 28 });
  assert.equal(ok.status, 200);
  const g = (await ctx.call('GET', '/api/customers/' + c, null, ctx.v.token)).body;
  assert.equal(g.plans[0].next_due, day(28), 'defaults to today plus interval');
  assert.equal((await ctx.call('GET', '/api/customers', null, ctx.v.token, { q: 'insulin' })).body.customers.length, 1);
  assert.equal((await ctx.call('GET', '/api/customers', null, ctx.v.token, { q: 'zzz' })).body.customers.length, 0);
});

test('contact outcomes: refilled moves next due by the interval, postponed needs a future date', async () => {
  const ctx = await setup(); const { pid, cid } = await withPlan(ctx, {}, { next_due: day(-3), interval_days: 30 });
  const send = (b, t) => ctx.call('POST', `/api/plans/${pid}/contact`, b, t || ctx.s.token);
  assert.equal((await send({ channel: 'call', outcome: 'refilled' }, ctx.v.token)).status, 403);
  assert.equal((await send({ channel: 'pigeon', outcome: 'refilled' })).status, 400);
  assert.equal((await send({ channel: 'call', outcome: 'maybe' })).status, 400);
  const nr = await send({ channel: 'call', outcome: 'no_answer' });
  assert.equal(nr.body.next_due, day(-3), 'still due after no answer');
  assert.equal((await send({ channel: 'sms', outcome: 'postponed', postpone_to: day(-1) })).status, 400);
  const p = await send({ channel: 'sms', outcome: 'postponed', postpone_to: day(5) });
  assert.equal(p.body.next_due, day(5));
  const r = await send({ channel: 'visit', outcome: 'refilled' });
  assert.equal(r.body.next_due, day(30));
  const g = (await ctx.call('GET', '/api/customers/' + cid, null, ctx.s.token)).body;
  assert.equal(g.contacts.length, 3);
  assert.equal(g.plans[0].next_due, day(30));
});

test('stopping a plan needs a reason, removes it from due and blocks more contacts', async () => {
  const ctx = await setup(); const { pid } = await withPlan(ctx, {}, { next_due: day(-1) });
  assert.equal((await ctx.call('POST', `/api/plans/${pid}/contact`, { channel: 'call', outcome: 'stopped' }, ctx.s.token)).status, 400);
  assert.equal((await ctx.call('POST', `/api/plans/${pid}/contact`, { channel: 'call', outcome: 'stopped', note: 'Switched pharmacy' }, ctx.s.token)).status, 200);
  assert.equal((await ctx.call('GET', '/api/due', null, ctx.s.token)).body.due.length, 0);
  assert.equal((await ctx.call('POST', `/api/plans/${pid}/contact`, { channel: 'call', outcome: 'reminded' }, ctx.s.token)).status, 409);
  const d = (await ctx.call('GET', '/api/dashboard', null, ctx.s.token)).body;
  assert.equal(d.stopped, 1); assert.equal(d.active, 0);
  assert.equal((await ctx.call('PATCH', `/api/plans/${pid}`, { status: 'active' }, ctx.s.token)).status, 200, 'can be restarted');
  assert.equal((await ctx.call('PATCH', `/api/plans/${pid}`, { status: 'stopped' }, ctx.s.token)).status, 400, 'reason needed');
});

test('customers who opted out can only be logged as visits', async () => {
  const ctx = await setup(); const { pid, cid } = await withPlan(ctx, { consent: false }, { next_due: day(0) });
  assert.equal((await ctx.call('POST', `/api/plans/${pid}/contact`, { channel: 'whatsapp', outcome: 'reminded' }, ctx.s.token)).status, 409);
  assert.equal((await ctx.call('POST', `/api/plans/${pid}/contact`, { channel: 'visit', outcome: 'refilled' }, ctx.s.token)).status, 200);
  assert.equal((await ctx.call('GET', '/api/customers/' + cid, null, ctx.s.token)).body.customer.consent, 0);
});

test('due list: overdue first, includes days overdue, optional look-ahead; dashboard counts', async () => {
  const ctx = await setup();
  await withPlan(ctx, { name: 'A', phone: '0100 000 0001' }, { next_due: day(-5), medicine: 'M1' });
  await withPlan(ctx, { name: 'B', phone: '0100 000 0002' }, { next_due: day(0), medicine: 'M2' });
  await withPlan(ctx, { name: 'C', phone: '0100 000 0003' }, { next_due: day(4), medicine: 'M3' });
  await withPlan(ctx, { name: 'D', phone: '0100 000 0004' }, { next_due: day(20), medicine: 'M4' });
  const due = (await ctx.call('GET', '/api/due', null, ctx.v.token)).body.due;
  assert.deepEqual(due.map((x) => x.medicine), ['M1', 'M2']);
  assert.equal(due[0].overdue_days, 5); assert.equal(due[1].overdue_days, 0);
  assert.deepEqual((await ctx.call('GET', '/api/due', null, ctx.v.token, { days: '7' })).body.due.map((x) => x.medicine), ['M1', 'M2', 'M3']);
  const d = (await ctx.call('GET', '/api/dashboard', null, ctx.v.token)).body;
  assert.deepEqual([d.overdue, d.due_today, d.upcoming, d.active, d.customers], [1, 1, 1, 4, 4]);
});

test('export: viewers cannot get the contact log, formulas neutralised; users: last admin protected', async () => {
  const ctx = await setup(); await withPlan(ctx, { name: '=cmd|x' });
  const e = await ctx.call('GET', '/api/export/customers', null, ctx.v.token);
  assert.equal(e.status, 200); assert.match(e.headers['content-type'], /text\/csv/); assert.ok(e.text.includes("'=cmd"));
  assert.equal((await ctx.call('GET', '/api/export/contacts', null, ctx.v.token)).status, 403);
  assert.equal((await ctx.call('GET', '/api/export/contacts', null, ctx.s.token)).status, 200);
  assert.equal((await ctx.call('GET', '/api/export/nope', null, ctx.s.token)).status, 404);
  const me = (await ctx.call('GET', '/api/me', null, ctx.admin)).body;
  assert.equal((await ctx.call('PATCH', '/api/users/' + me.id, { role: 'viewer' }, ctx.admin)).status, 409);
  await ctx.call('PATCH', '/api/users/' + ctx.s.id, { active: false }, ctx.admin);
  assert.equal((await ctx.call('GET', '/api/customers', null, ctx.s.token)).status, 401);
  assert.equal((await ctx.call('GET', '/api/audit', null, ctx.v.token)).status, 403);
});
