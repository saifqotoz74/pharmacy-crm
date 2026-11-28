const a = require("assert"), c = require("./core"), T = "2026-11-28";
const s = c.newState();
const x = c.addCustomer(s, { name: "Mona Adel", phone: "0100", medication: "Metformin 500", lastFill: "2026-11-01", daysSupply: 30 });
const y = c.addCustomer(s, { name: "Omar Saad", medication: "Amlodipine", lastFill: "2026-10-20", daysSupply: 30 });
c.addCustomer(s, { name: "Hana Y", medication: "Vit D", lastFill: "2026-11-25", daysSupply: 30 });
a.strictEqual(c.dueDate(x), "2026-12-01");
let f = c.followUps(s, T, 7);
a.deepStrictEqual(f.map((i) => i.name), ["Omar Saad", "Mona Adel"]); // Omar overdue first
a.strictEqual(f[0].overdueDays, 9); a.strictEqual(f[1].overdueDays, 0);
c.move(s, y.id, "Contacted", T, "Left voicemail");
a.strictEqual(c.followUps(s, T)[0].stageNow, "Contacted"); a.strictEqual(y.notes.length, 1);
c.move(s, y.id, "Picked up", T);
a.strictEqual(y.lastFill, T); a.strictEqual(y.stage, null);
a.deepStrictEqual(c.followUps(s, T, 7).map((i) => i.name), ["Mona Adel"]); // Omar's next cycle is 30 days away
a.deepStrictEqual(c.stats(s), { customers: 3, inProgress: 0, refillsCompleted: 1 });
a.throws(() => c.addCustomer(s, { name: "", medication: "x", lastFill: T, daysSupply: 1 }), /Name/);
a.throws(() => c.addCustomer(s, { name: "A", medication: "x", lastFill: "bad", daysSupply: 1 }), /Last fill/);
a.throws(() => c.move(s, 99, "Due", T), /Unknown customer/);
console.log("ok");
