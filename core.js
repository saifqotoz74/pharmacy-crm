// Refill follow-up pipeline for a pharmacy. Dates are ISO strings.
const STAGES = ["Due", "Contacted", "Confirmed", "Picked up"];
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
function newState() { return { customers: [], seq: 1 }; }
function addCustomer(s, { name, phone, medication, lastFill, daysSupply }) {
  if (!name || !String(name).trim()) throw new Error("Name is required");
  if (!medication || !String(medication).trim()) throw new Error("Medication is required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastFill || "")) throw new Error("Last fill date is required");
  if (!(Number(daysSupply) > 0)) throw new Error("Days of supply must be above zero");
  const c = { id: s.seq++, name: String(name).trim(), phone: phone || "", medication: String(medication).trim(), lastFill, daysSupply: Number(daysSupply), stage: null, notes: [] };
  s.customers.push(c); return c;
}
const dueDate = (c) => addDays(c.lastFill, c.daysSupply);
// Who needs a call: refill due within `window` days (or overdue), not yet picked up this cycle.
function followUps(s, today, window = 7) {
  return s.customers.map((c) => ({ c, due: dueDate(c) })).filter(({ c, due }) => daysBetween(today, due) <= window && c.stage !== "Picked up")
    .map(({ c, due }) => ({ ...c, due, overdueDays: Math.max(0, daysBetween(due, today)), stageNow: c.stage || "Due" }))
    .sort((a, b) => a.due.localeCompare(b.due));
}
function move(s, id, stage, today, note = "") {
  const c = s.customers.find((x) => x.id === id); if (!c) throw new Error("Unknown customer");
  if (!STAGES.includes(stage)) throw new Error("Unknown stage");
  c.stage = stage; if (note) c.notes.push({ date: today, text: note });
  if (stage === "Picked up") { c.lastFill = today; c.stage = null; c.notes.push({ date: today, text: "Refill picked up" }); }
  return c;
}
// Share of customers who were contacted and then picked up, among those who had a follow-up logged.
function stats(s) {
  const n = s.customers.length, active = s.customers.filter((c) => c.stage).length, pickedUp = s.customers.reduce((k, c) => k + c.notes.filter((x) => x.text === "Refill picked up").length, 0);
  return { customers: n, inProgress: active, refillsCompleted: pickedUp };
}
if (typeof module !== "undefined") module.exports = { STAGES, newState, addCustomer, dueDate, followUps, move, stats, daysBetween };
