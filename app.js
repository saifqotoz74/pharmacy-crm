const KEY = "pharmacy-crm-v1";
let S = JSON.parse(localStorage.getItem(KEY) || "null") || newState();
const today = () => new Date().toISOString().slice(0, 10);
const save = () => localStorage.setItem(KEY, JSON.stringify(S));
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const VIEWS = { board: "Refill board", customers: "Customers" };
let view = "board", msg = "", win = 7;
function nav() {
  const n = document.getElementById("nav");
  n.innerHTML = "<h1>Refill CRM</h1>" + Object.entries(VIEWS).map(([k, v]) => `<button data-v="${k}" aria-current="${k === view}">${v}</button>`).join("");
  n.onclick = (e) => { const b = e.target.closest("button"); if (b) { view = b.dataset.v; msg = ""; render(); } };
}
const NEXT = { Due: "Contacted", Contacted: "Confirmed", Confirmed: "Picked up" };
const V = {
  board() {
    const f = followUps(S, today(), win), st = stats(S);
    return `<h2>Refill board</h2><div class="cards"><div class="card"><b>${f.length}</b><span>Customers to follow up</span></div><div class="card"><b>${st.inProgress}</b><span>In progress</span></div><div class="card"><b>${st.refillsCompleted}</b><span>Refills completed</span></div></div>
    <div class="row"><label>Show refills due within<select id="win">${[3, 7, 14, 30].map((d) => `<option ${d === win ? "selected" : ""} value="${d}">${d} days</option>`).join("")}</select></label></div>
    <div class="cols">${STAGES.slice(0, 3).map((g) => `<div class="col"><h3>${g}</h3>${f.filter((x) => x.stageNow === g).map((x) => `<div class="item"><b>${esc(x.name)}</b><small>${esc(x.medication)}</small><small>Due ${x.due}${x.overdueDays ? ` <span class="tag bad">${x.overdueDays}d overdue</span>` : ""}</small>${x.phone ? `<small>${esc(x.phone)}</small>` : ""}${x.notes.length ? `<small>Last note: ${esc(x.notes[x.notes.length - 1].text)}</small>` : ""}<button class="btn sm" data-id="${x.id}" data-to="${NEXT[g]}">${NEXT[g] === "Picked up" ? "Mark picked up" : "Move to " + NEXT[g]}</button></div>`).join("") || '<div class="empty">None</div>'}</div>`).join("")}</div>`;
  },
  customers() {
    return `<h2>Customers</h2><div class="panel"><form id="f-c" class="row"><label>Name<input name="name" required></label><label>Phone<input name="phone"></label><label>Medication<input name="medication" required></label>
      <label>Last fill<input name="lastFill" type="date" required></label><label>Days supplied<input name="daysSupply" type="number" min="1" required></label><button class="btn">Add customer</button></form><div class="msg">${esc(msg)}</div>
      ${S.customers.length ? `<table><tr><th>Name</th><th>Medication</th><th>Last fill</th><th>Next due</th><th>Status</th></tr>${S.customers.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.medication)}</td><td>${c.lastFill}</td><td>${dueDate(c)}</td><td>${c.stage ? `<span class="tag ok">${c.stage}</span>` : "-"}</td></tr>`).join("")}</table>` : '<div class="empty">No customers yet.</div>'}</div>`;
  },
};
function render() {
  nav(); const m = document.getElementById("main"); m.innerHTML = V[view]();
  const f = m.querySelector("#f-c"); if (f) f.onsubmit = (e) => { e.preventDefault(); try { addCustomer(S, Object.fromEntries(new FormData(f))); msg = ""; save(); } catch (x) { msg = x.message; } render(); };
  const w = m.querySelector("#win"); if (w) w.onchange = () => { win = +w.value; render(); };
  m.querySelectorAll("button[data-to]").forEach((b) => (b.onclick = () => { let note = ""; if (b.dataset.to === "Contacted") note = prompt("Note (optional)") || ""; move(S, +b.dataset.id, b.dataset.to, today(), note); save(); render(); }));
}
render();
