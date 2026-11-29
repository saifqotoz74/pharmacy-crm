'use strict';
(function () {
  // ---------- tiny helpers ----------
  const $app = document.getElementById('app');
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) { if (kid === null || kid === undefined || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
    return el;
  }
  const money = (c) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const today = () => new Date().toLocaleDateString('en-CA');
  
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem('pharmacy-crm-session') || 'null'); } catch { session = null; }
  const save = (s) => { session = s; if (s) sessionStorage.setItem('pharmacy-crm-session', JSON.stringify(s)); else sessionStorage.removeItem('pharmacy-crm-session'); };

  async function api(method, path, body, raw) {
    const res = await fetch('/api' + path, {
      method, headers: Object.assign({ 'content-type': 'application/json' }, session ? { authorization: 'Bearer ' + session.token } : {}),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (raw && res.ok) return res;
    let j = {};
    try { j = await res.json(); } catch { /* not json */ }
    if (res.status === 401 && session) { save(null); render(); throw new Error('Session ended. Please sign in again.'); }
    if (!res.ok) throw new Error(j.error || 'Request failed (' + res.status + ')');
    return j;
  }
  function toast(msg) { const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }

  function modal(title, body) {
    const dlg = h('dialog', {}, h('h1', {}, title), body);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    return dlg;
  }
  function errBox() { return h('div', { class: 'err', role: 'alert', hidden: true }); }
  function showErr(box, e) { box.textContent = e.message || String(e); box.hidden = false; }
  // wrap a submit handler: disables the button, shows errors
  function form(fields, onSubmit, label, extra) {
    const err = errBox();
    const btn = h('button', { class: 'btn', type: 'submit' }, label);
    const f = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; btn.disabled = true;
      try { await onSubmit(Object.fromEntries(new FormData(f).entries())); } catch (x) { showErr(err, x); } finally { btn.disabled = false; }
    } }, err, fields, h('div', { class: 'row' }, btn, extra));
    return f;
  }
  const field = (label, name, opts = {}) => {
    const id = 'f-' + name + Math.random().toString(36).slice(2, 6);
    let input;
    if (opts.options) input = h('select', { id, name }, opts.options.map(([v, t]) => h('option', { value: v, selected: String(opts.value) === String(v) }, t)));
    else if (opts.area) input = h('textarea', { id, name, maxlength: opts.max }, opts.value || '');
    else input = h('input', { id, name, type: opts.type || 'text', value: opts.value, autocomplete: opts.auto || 'off', inputmode: opts.mode, min: opts.min, step: opts.step, maxlength: opts.max, required: opts.required });
    return h('div', { class: 'field' }, h('label', { for: id }, label), input);
  };

  // ---------- auth screens ----------
  async function authScreen() {
    let needs = false;
    try { needs = (await api('GET', '/setup-status')).needs_setup; } catch (e) { $app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'err' }, e.message))); return; }
    const f = needs
      ? form([field('Your name', 'name', { required: true, auto: 'name' }), field('Username', 'username', { required: true, auto: 'username' }), field('Password (8+ characters)', 'password', { type: 'password', auto: 'new-password' })],
        async (v) => { save(await api('POST', '/setup', v)); render(); }, 'Create admin account')
      : form([field('Username', 'username', { required: true, auto: 'username' }), field('Password', 'password', { type: 'password', auto: 'current-password' })],
        async (v) => { save(await api('POST', '/login', v)); location.hash = '#/dashboard'; render(); }, 'Sign in');
    $app.replaceChildren(h('div', { class: 'auth' }, h('h1', {}, 'Pharmacy CRM'),
      h('div', { class: 'card' }, needs ? h('p', { class: 'note' }, 'First run. This account becomes the admin and can add agents and viewers.') : null, f)));
  }


  // ---------- shell ----------
  const NAV = [
    ['dashboard', 'Today', ['admin', 'staff', 'viewer']],
    ['customers', 'Customers', ['admin', 'staff', 'viewer']],
    ['team', 'Team', ['admin']],
    ['account', 'Account', ['admin', 'staff', 'viewer']]
  ];
  function shell(active, content) {
    const u = session.user;
    const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, h('div', { class: 'brand' }, 'Pharmacy CRM'),
      NAV.filter((n) => n[2].includes(u.role)).map((n) => h('a', { href: '#/' + n[0], class: active === n[0] ? 'on' : '', 'aria-current': active === n[0] ? 'page' : false }, n[1])),
      h('div', { class: 'who' }, u.name, h('br'), u.role));
    $app.replaceChildren(h('div', { class: 'shell' }, nav, h('main', {}, content)));
  }
  const canWrite = () => session.user.role !== 'viewer';
  const stat = (n, label, cls) => h('div', { class: 'stat' }, h('b', { class: cls || '' }, n), h('span', {}, label));
  const todayStr = () => new Date().toLocaleDateString('en-CA');
  const CH = { call: 'Call', whatsapp: 'WhatsApp', sms: 'SMS', visit: 'In person' };
  const OUT = { reminded: ['Reminded', ''], refilled: ['Refilled', 'ok'], no_answer: ['No answer', 'warn'], postponed: ['Postponed', ''], stopped: ['Stopped', 'bad'] };
  const when = (ts) => ts.slice(0, 16).replace('T', ' ') + ' UTC';
  const dueBadge = (r) => r.overdue_days > 0 ? h('span', { class: 'badge bad' }, r.overdue_days + (r.overdue_days === 1 ? ' day late' : ' days late')) : r.next_due === todayStr() ? h('span', { class: 'badge warn' }, 'Due today') : h('span', { class: 'badge' }, r.next_due.slice(5));

  async function viewDashboard() {
    const [d, due] = await Promise.all([api('GET', '/dashboard?today=' + todayStr()), api('GET', '/due?today=' + todayStr() + '&days=7')]);
    const stats = h('div', { class: 'stats' }, stat(d.overdue, 'Late refills', d.overdue ? 'neg' : ''), stat(d.due_today, 'Due today'), stat(d.upcoming, 'Next 7 days'), stat(d.refilled_7d, 'Refilled this week'), stat(d.retention === null ? '-' : d.retention + '%', 'Plans still active'));
    const list = h('div', { class: 'card' }, h('h2', {}, 'Refill queue'), due.due.length ? due.due.map((r) => h('div', { class: 'item' },
      h('div', { class: 'main' }, h('a', { class: 't', href: '#/customer/' + r.customer_id }, r.customer_name), h('div', { class: 'muted small' }, r.medicine + (r.consent ? '' : ' · no reminders') + (r.last_contact ? ' · last contact ' + r.last_contact.slice(0, 10) : ''))),
      dueBadge(r), canWrite() ? h('button', { class: 'btn sm', onclick: () => contactDialog(r) }, 'Log contact') : null)) : h('p', { class: 'muted' }, 'No refills due in the next 7 days.'));
    shell('dashboard', [h('div', { class: 'row sp' }, h('h1', {}, 'Today'), canWrite() ? h('button', { class: 'btn', onclick: () => customerDialog() }, 'New customer') : null), stats, list]);
  }

  function contactDialog(plan) {
    let dlg;
    const out = field('What happened', 'outcome', { options: Object.keys(OUT).map((k) => [k, OUT[k][0]]), value: 'reminded' });
    const f = form([h('p', { class: 'muted' }, (plan.customer_name || '') + ' · ' + plan.medicine), field('How', 'channel', { options: Object.keys(CH).filter((k) => plan.consent !== 0 || k === 'visit').map((k) => [k, CH[k]]), value: plan.consent === 0 ? 'visit' : 'call' }), out,
      field('Postpone to (only if postponed)', 'postpone_to', { type: 'date' }), field('Note', 'note', { area: true, max: 500 })],
    async (v) => {
      const body = { channel: v.channel, outcome: v.outcome, note: v.note };
      if (v.outcome === 'postponed') body.postpone_to = v.postpone_to;
      await api('POST', '/plans/' + plan.id + '/contact', body); dlg.close(); toast('Saved'); render();
    }, 'Save', h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal('Log contact', f);
  }

  function customerDialog(x) {
    let dlg;
    const f = form([field('Name', 'name', { value: x && x.name, required: true, max: 100 }), field('Phone', 'phone', { value: x && x.phone, type: 'tel', mode: 'tel', required: true, max: 30 }),
      field('Notes', 'notes', { area: true, max: 1000, value: x && x.notes }),
      field('Reminders', 'consent', { options: [['1', 'Happy to be reminded'], ['0', 'Do not remind (visits only)']], value: x ? String(x.consent) : '1' })],
    async (v) => {
      const body = { name: v.name, phone: v.phone, notes: v.notes, consent: v.consent === '1' };
      if (x) await api('PATCH', '/customers/' + x.id, body); else { const r = await api('POST', '/customers', body); location.hash = '#/customer/' + r.id; }
      dlg.close(); toast('Saved'); render();
    }, 'Save', h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal(x ? 'Edit customer' : 'New customer', f);
  }

  async function viewCustomers() {
    const q = h('input', { type: 'search', placeholder: 'Search name, phone or medicine', 'aria-label': 'Search', class: 'grow' });
    const list = h('div', { class: 'card' });
    async function load() {
      const p = new URLSearchParams(); if (q.value.trim()) p.set('q', q.value.trim());
      const r = await api('GET', '/customers?' + p);
      list.replaceChildren(...(r.customers.length ? r.customers.map((x) => h('div', { class: 'item' }, h('div', { class: 'main' }, h('a', { class: 't', href: '#/customer/' + x.id }, x.name), h('div', { class: 'muted small' }, x.phone + (x.active_plans ? ' · ' + x.active_plans + ' active plan' + (x.active_plans > 1 ? 's' : '') : ' · no plans') + (x.consent ? '' : ' · no reminders'))), x.next_due ? h('span', { class: 'badge ' + (x.next_due < todayStr() ? 'bad' : '') }, 'Next ' + x.next_due.slice(5)) : null)) : [h('p', { class: 'muted' }, 'No customers match.')]));
    }
    let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => load().catch((e) => toast(e.message)), 200); });
    shell('customers', [h('div', { class: 'row sp' }, h('h1', {}, 'Customers'), canWrite() ? h('button', { class: 'btn', onclick: () => customerDialog() }, 'New customer') : null), h('div', { class: 'row', style: 'margin-bottom:12px' }, q), list]);
    await load();
  }

  function planDialog(cid, x) {
    let dlg;
    const f = form([field('Medicine', 'medicine', { value: x && x.medicine, required: true, max: 120 }), field('Refill every (days)', 'interval_days', { type: 'number', mode: 'numeric', min: 1, value: x ? x.interval_days : 30 }), field('Next refill due', 'next_due', { type: 'date', value: x && x.next_due })],
    async (v) => {
      const body = { medicine: v.medicine, interval_days: Number(v.interval_days) }; if (v.next_due) body.next_due = v.next_due;
      if (x) await api('PATCH', '/plans/' + x.id, body); else await api('POST', '/customers/' + cid + '/plans', body);
      dlg.close(); toast('Saved'); render();
    }, 'Save', h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal(x ? 'Edit plan' : 'New refill plan', f);
  }

  async function viewCustomer(id) {
    const r = await api('GET', '/customers/' + id);
    const x = r.customer;
    const td = todayStr();
    const info = h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('div', {}, h('h1', { style: 'margin-bottom:4px' }, x.name), h('div', { class: 'muted' }, x.phone)), x.consent ? null : h('span', { class: 'badge bad' }, 'No reminders')),
      x.notes ? h('p', { style: 'white-space:pre-wrap' }, x.notes) : null,
      canWrite() ? h('div', { class: 'actions', style: 'margin-top:8px' }, h('button', { class: 'btn sm alt', onclick: () => customerDialog(x) }, 'Edit')) : null);
    const plans = h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('h2', { style: 'margin:0' }, 'Refill plans'), canWrite() ? h('button', { class: 'btn sm', onclick: () => planDialog(id) }, 'Add plan') : null),
      r.plans.length ? r.plans.map((p) => h('div', { class: 'item' }, h('div', { class: 'main' }, h('div', { class: 't' }, p.medicine), h('div', { class: 'muted small' }, p.status === 'active' ? 'Every ' + p.interval_days + ' days · next ' + p.next_due : 'Stopped: ' + p.stop_reason)),
        p.status === 'active' && p.next_due < td ? h('span', { class: 'badge bad' }, 'Late') : p.status === 'stopped' ? h('span', { class: 'badge' }, 'Stopped') : null,
        canWrite() ? h('div', { class: 'actions' }, p.status === 'active' ? [h('button', { class: 'btn sm', onclick: () => contactDialog(Object.assign({ customer_name: x.name, consent: x.consent }, p)) }, 'Log contact'), h('button', { class: 'btn sm alt', onclick: () => planDialog(id, p) }, 'Edit')]
          : h('button', { class: 'btn sm alt', onclick: async () => { try { await api('PATCH', '/plans/' + p.id, { status: 'active' }); render(); } catch (e) { toast(e.message); } } }, 'Restart')) : null)) : h('p', { class: 'muted' }, 'No plans yet.'));
    const log = h('div', { class: 'card' }, h('h2', {}, 'Contact history'), r.contacts.length ? r.contacts.map((k) => h('div', { class: 'item small' }, h('div', { class: 'main' }, h('span', { class: 'badge ' + OUT[k.outcome][1] }, OUT[k.outcome][0]), ' ' + [CH[k.channel], k.medicine, k.by_name].filter(Boolean).join(' · '), k.note ? h('div', {}, k.note) : null, h('div', { class: 'muted' }, when(k.ts))))) : h('p', { class: 'muted' }, 'Nobody has been in touch yet.'));
    shell('customers', [h('p', {}, h('a', { href: '#/customers' }, 'All customers')), info, plans, log]);
  }

  async function viewTeam() {
    const [u, a] = await Promise.all([api('GET', '/users'), api('GET', '/audit')]);
    const rows = u.users.map((x) => h('div', { class: 'item' }, h('div', { class: 'main' }, h('div', { class: 't' }, x.name), h('div', { class: 'muted small' }, x.username + ' · ' + x.role)), x.active ? null : h('span', { class: 'badge bad' }, 'Disabled'), h('div', { class: 'actions' }, h('button', { class: 'btn sm alt', onclick: () => userDialog(x) }, 'Edit'))));
    const log = h('div', { class: 'card' }, h('h2', {}, 'Recent activity'), a.audit.slice(0, 40).map((e) => h('div', { class: 'item small' }, h('div', { class: 'main' }, (e.username || 'system') + ' ' + e.action + ' ' + e.entity + (e.entity_id ? ' #' + e.entity_id : ''), e.detail ? h('span', { class: 'muted' }, ' · ' + e.detail) : null), h('div', { class: 'muted' }, e.ts.slice(0, 16).replace('T', ' ')))));
    shell('team', [h('div', { class: 'row sp' }, h('h1', {}, 'Team'), h('button', { class: 'btn', onclick: () => userDialog() }, 'Add user')), h('div', { class: 'card' }, rows), log]);
  }
  function userDialog(x) {
    let dlg;
    const f = form([field('Name', 'name', { value: x && x.name, required: true, max: 80 }), x ? null : field('Username', 'username', { required: true, max: 40 }),
      field('Role', 'role', { options: [['staff', 'Pharmacist'], ['viewer', 'Viewer (read only)'], ['admin', 'Admin']], value: x ? x.role : 'staff' }),
      x ? field('Status', 'active', { options: [['1', 'Active'], ['0', 'Disabled']], value: x.active ? '1' : '0' }) : null,
      field(x ? 'New password (leave empty to keep)' : 'Password (8+ characters)', 'password', { type: 'password', auto: 'new-password' })],
    async (v) => {
      if (x) { const body = { name: v.name, role: v.role, active: v.active === '1' }; if (v.password) body.password = v.password; await api('PATCH', '/users/' + x.id, body); } else await api('POST', '/users', v);
      dlg.close(); toast('Saved'); render();
    }, 'Save', h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal(x ? 'Edit user' : 'Add user', f);
  }

  function viewAccount() {
    const u = session.user;
    const pw = form([field('Current password', 'current_password', { type: 'password', auto: 'current-password' }), field('New password (8+ characters)', 'new_password', { type: 'password', auto: 'new-password' })],
      async (v) => { await api('POST', '/password', v); toast('Password changed'); pw.reset(); }, 'Change password');
    const dl = (kind) => h('button', { class: 'btn alt', onclick: async () => {
      try { const res = await api('GET', '/export/' + kind, undefined, true); const blob = await res.blob(); const a = h('a', { href: URL.createObjectURL(blob), download: 'pharmacy-crm-' + kind + '.csv' }); document.body.append(a); a.click(); a.remove(); } catch (e) { toast(e.message); }
    } }, kind[0].toUpperCase() + kind.slice(1));
    shell('account', [h('h1', {}, 'Account'), h('div', { class: 'card' }, h('p', {}, u.name + ' · ' + u.role + ' · ' + u.username)), h('div', { class: 'card' }, h('h2', {}, 'Change password'), pw),
      h('div', { class: 'card' }, h('h2', {}, 'Export CSV'), h('div', { class: 'row' }, dl('customers'), dl('plans'), u.role !== 'viewer' ? dl('contacts') : null)),
      h('button', { class: 'btn danger', onclick: () => { save(null); render(); } }, 'Sign out')]);
  }

  // ---------- router ----------
  let busy = 0;
  async function render() {
    const n = ++busy;
    document.querySelectorAll('dialog').forEach((d) => d.close());
    if (!session) return authScreen();
    const parts = (location.hash.replace(/^#\//, '') || 'dashboard').split('/');
    try {
      switch (parts[0]) {
        case 'customers': await viewCustomers(); break;
        case 'customer': await viewCustomer(parts[1]); break;
        case 'team': if (session.user.role !== 'admin') throw new Error('Not available for your role'); await viewTeam(); break;
        case 'account': viewAccount(); break;
        default: await viewDashboard();
      }
    } catch (e) {
      if (n !== busy || !session) return;
      shell('dashboard', [h('div', { class: 'err' }, e.message), h('a', { href: '#/dashboard' }, 'Back to stock')]);
    }
  }
  window.addEventListener('hashchange', render);
  render();
})();
