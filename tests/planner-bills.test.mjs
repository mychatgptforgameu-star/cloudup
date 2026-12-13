import test from "node:test";
import assert from "node:assert/strict";
import { feature, CATS, catEmoji, empty, normalize, addBill, editBill, deleteBill, togglePaid, monthView, onDate } from "../planner/features/bills.js";

const TODAY = "2026-12-14";

function deepFreeze(obj) {
  if (obj && typeof obj === "object") {
    for (const v of Object.values(obj)) deepFreeze(v);
    Object.freeze(obj);
  }
  return obj;
}

function data(over = {}) {
  return {
    bills: [
      { id: "b1", name: "ค่าไฟ", amount: 450.5, day: 5, cat: "น้ำไฟ", active: true },
      { id: "b2", name: "ค่าเน็ต", amount: 300, day: 20, cat: "เน็ต/มือถือ", active: true },
      { id: "b3", name: "ผ่อนรถ", amount: 2500, day: 31, cat: "ผ่อน", active: false },
    ],
    paid: { "2026-12": { b2: "2026-12-10" } },
    ...over,
  };
}

test("empty has the contract shape", () => {
  assert.deepEqual(empty(), { bills: [], paid: {} });
  assert.equal(typeof feature.empty, "function");
  assert.equal(feature.id, "bills");
  assert.equal(feature.group, "plan");
  assert.equal(feature.emoji, "🧾");
  assert.equal(feature.title, "บิลค่าใช้จ่ายรายเดือน");
});

test("CATS lists the seven categories, each with an emoji", () => {
  assert.deepEqual(CATS.map((c) => c.name), ["บ้าน", "น้ำไฟ", "เน็ต/มือถือ", "ผ่อน", "ประกัน", "บัตรเครดิต", "อื่นๆ"]);
  assert.deepEqual(CATS.map((c) => c.emoji), ["🏠", "💡", "📶", "🚗", "🛡️", "💳", "🧾"]);
  assert.equal(catEmoji("บ้าน"), "🏠");
  assert.equal(catEmoji("nope"), "🧾");
});

test("normalize turns garbage into empty", () => {
  for (const bad of [undefined, null, "garbage", 3, [], true]) {
    assert.deepEqual(normalize(bad), empty());
  }
});

test("normalize repairs bad items and keeps good ones", () => {
  const raw = {
    bills: [
      { id: "ok", name: "  ค่าเช่า ", amount: 12.345, day: 99, cat: "บ้าน", active: "yes" },
      { name: "no id", amount: 1, day: 1 },
      { id: "", name: "empty id", amount: 1, day: 1 },
      { id: "amt", name: "bad amount", amount: "5", day: 1 },
      { id: "neg", name: "neg", amount: -1, day: 1 },
      { id: "nm", amount: 3, day: 1 },
      { id: "day", name: "bad day", amount: 0, day: "x", cat: "วาง" },
      "junk",
      null,
      { id: "ok2", name: "ok2", amount: 1, day: 10, cat: "ประกัน", active: false },
    ],
    paid: {
      "2026-12": { ok: "2026-12-01", bad: "nope" },
      "2026-13": { ok: "2026-12-02" },
      "2026-11": { ok: "2026-11-01" },
      nope: { ok: "2026-11-01" },
    },
  };
  const out = normalize(raw);
  assert.deepEqual(out.bills.map((b) => b.id), ["ok", "day", "ok2"]);
  assert.deepEqual(out.bills[0], { id: "ok", name: "ค่าเช่า", amount: 12.35, day: 31, cat: "บ้าน", active: true });
  assert.deepEqual(out.bills[1], { id: "day", name: "bad day", amount: 0, day: 1, cat: "อื่นๆ", active: true });
  assert.equal(out.bills[2].active, false);
  assert.deepEqual(out.paid, { "2026-12": { ok: "2026-12-01" }, "2026-11": { ok: "2026-11-01" } });
  assert.deepEqual(normalize(normalize(raw)), out);
});

test("normalize keeps an equal empty object equal", () => {
  const e = empty();
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(e))), e);
});

test("addBill validates name and amount", () => {
  const base = data();
  assert.equal(addBill(base, { name: "  ", amount: 10, day: 3 }), base);
  assert.equal(addBill(base, { name: "x", amount: NaN, day: 3 }), base);
  assert.equal(addBill(base, { name: "x", amount: -2, day: 3 }), base);
  assert.equal(addBill(base, { name: "x", amount: null, day: 3 }), base);
  const out = addBill(base, { name: "  ค่าน้ำ ", amount: "80.125", day: 45, cat: "วาง" });
  const added = out.bills[out.bills.length - 1];
  assert.equal(out.bills.length, 4);
  assert.equal(added.name, "ค่าน้ำ");
  assert.equal(added.amount, 80.13);
  assert.equal(added.day, 31);
  assert.equal(added.cat, "อื่นๆ");
  assert.equal(added.active, true);
  assert.equal(typeof added.id, "string");
  assert.ok(added.id.length > 0);
  assert.deepEqual(out.paid, base.paid);
});

test("addBill allows amount 0 and a valid category", () => {
  const out = addBill(empty(), { name: "ของฟรี", amount: 0, day: 7, cat: "อื่นๆ" });
  assert.equal(out.bills.length, 1);
  assert.equal(out.bills[0].amount, 0);
  assert.equal(out.bills[0].day, 7);
});

test("editBill patches fields and keeps the rest", () => {
  const base = data();
  const out = editBill(base, "b1", { name: " ค่าไฟใหม่ ", amount: 999.999, day: 0, cat: "บ้าน", active: false });
  const bill = out.bills.find((b) => b.id === "b1");
  assert.deepEqual(bill, { id: "b1", name: "ค่าไฟใหม่", amount: 1000, day: 1, cat: "บ้าน", active: false });
  assert.equal(out.bills.find((b) => b.id === "b2").name, "ค่าเน็ต");
  assert.deepEqual(out.paid, base.paid);
});

test("editBill rejects bad values and unknown ids", () => {
  const base = data();
  assert.equal(editBill(base, "zz", { name: "x" }), base);
  assert.equal(editBill(base, "b1", { name: "  " }), base);
  assert.equal(editBill(base, "b1", { amount: -1 }), base);
  const out = editBill(base, "b1", { cat: "วาง", day: "x" });
  assert.equal(out.bills[0].cat, "อื่นๆ");
  assert.equal(out.bills[0].day, 1);
});

test("deleteBill removes the bill and every paid mark for it", () => {
  const base = {
    bills: [
      { id: "a", name: "a", amount: 1, day: 1, cat: "อื่นๆ", active: true },
      { id: "b", name: "b", amount: 2, day: 2, cat: "อื่นๆ", active: true },
    ],
    paid: { "2026-12": { a: "2026-12-01", b: "2026-12-02" }, "2026-11": { a: "2026-11-01" } },
  };
  const out = deleteBill(base, "a");
  assert.deepEqual(out.bills.map((x) => x.id), ["b"]);
  assert.deepEqual(out.paid, { "2026-12": { b: "2026-12-02" } });
  assert.equal(deleteBill(base, "zz"), base);
  const all = deleteBill(deleteBill(base, "a"), "b");
  assert.deepEqual(all.paid, {});
});

test("togglePaid sets today, toggles off and drops empty months", () => {
  const base = data();
  const on = togglePaid(base, "b1", "2026-12", TODAY);
  assert.equal(on.paid["2026-12"].b1, TODAY);
  assert.equal(on.paid["2026-12"].b2, "2026-12-10");
  const off = togglePaid(on, "b1", "2026-12", TODAY);
  assert.equal(off.paid["2026-12"].b1, undefined);
  const only = togglePaid(togglePaid(base, "b1", "2026-10", TODAY), "b1", "2026-10", TODAY);
  assert.equal(only.paid["2026-10"], undefined);
  assert.equal(togglePaid(base, "zz", "2026-12", TODAY), base);
});

test("monthView lists active bills, sorted, with due, paid and overdue", () => {
  const view = monthView(data(), "2026-12", TODAY);
  assert.deepEqual(view.rows.map((r) => r.bill.id), ["b1", "b2"]);
  assert.equal(view.rows[0].due, "2026-12-05");
  assert.equal(view.rows[0].paidOn, "");
  assert.equal(view.rows[0].overdue, true);
  assert.equal(view.rows[1].due, "2026-12-20");
  assert.equal(view.rows[1].paidOn, "2026-12-10");
  assert.equal(view.rows[1].overdue, false);
  assert.equal(view.total, 750.5);
  assert.equal(view.paid, 300);
  assert.equal(view.left, 450.5);
});

test("monthView sorts same due days by name and clamps day 31 into February", () => {
  const two = {
    bills: [
      { id: "z", name: "ข", amount: 1, day: 3, cat: "อื่นๆ", active: true },
      { id: "y", name: "ก", amount: 1, day: 3, cat: "อื่นๆ", active: true },
    ],
    paid: {},
  };
  assert.deepEqual(monthView(two, "2026-12", TODAY).rows.map((r) => r.bill.name), ["ก", "ข"]);
  const feb = { bills: [{ id: "f", name: "f", amount: 1, day: 31, cat: "อื่นๆ", active: true }], paid: {} };
  assert.equal(monthView(feb, "2026-02", TODAY).rows[0].due, "2026-02-28");
  assert.equal(monthView(feb, "2028-02", TODAY).rows[0].due, "2028-02-29");
  assert.equal(monthView(feb, "2026-04", TODAY).rows[0].due, "2026-04-30");
});

test("monthView on data with no bills is empty and zero", () => {
  assert.deepEqual(monthView(empty(), "2026-12", TODAY), { rows: [], total: 0, paid: 0, left: 0 });
  assert.deepEqual(monthView(empty(), "2027-05", TODAY), { rows: [], total: 0, paid: 0, left: 0 });
});

test("monthView rounds totals to 2 decimals", () => {
  const many = {
    bills: [0.1, 0.2, 0.3].map((a, i) => ({ id: "r" + i, name: "r" + i, amount: a, day: 1, cat: "อื่นๆ", active: true })),
    paid: { "2026-12": { r0: "2026-12-01" } },
  };
  const view = monthView(many, "2026-12", TODAY);
  assert.equal(view.total, 0.6);
  assert.equal(view.paid, 0.1);
  assert.equal(view.left, 0.5);
});

test("onDate returns the exact text and paid flag for its due day", () => {
  const bills = {
    bills: [{ id: "b1", name: "ค่าไฟ", amount: 450.5, day: 5, cat: "น้ำไฟ", active: true }],
    paid: { "2026-12": { b1: "2026-12-05" } },
  };
  assert.deepEqual(onDate(bills, "2026-12-05"), [{ text: "ค่าไฟ 450.50 บาท", done: true }]);
  assert.deepEqual(onDate(data(), "2026-12-20"), [{ text: "ค่าเน็ต 300 บาท", done: true }]);
  assert.deepEqual(onDate(data(), "2026-12-06"), []);
  assert.deepEqual(onDate(data(), "2026-12-31"), []);
});

test("onDate clamps into short months and skips inactive bills", () => {
  const bills = {
    bills: [
      { id: "f", name: "ผ่อน", amount: 1000, day: 31, cat: "ผ่อน", active: true },
      { id: "h", name: "ซ่อน", amount: 5, day: 28, cat: "อื่นๆ", active: false },
    ],
    paid: {},
  };
  assert.deepEqual(onDate(bills, "2026-02-28"), [{ text: "ผ่อน 1,000 บาท", done: false }]);
  assert.deepEqual(onDate(bills, "2026-02-29"), []);
});

test("model functions never mutate a deep-frozen input", () => {
  const frozen = deepFreeze(data());
  const snapshot = JSON.parse(JSON.stringify(frozen));
  normalize(frozen);
  monthView(frozen, "2026-12", TODAY);
  onDate(frozen, "2026-12-05");
  togglePaid(frozen, "b1", "2026-12", TODAY);
  editBill(frozen, "b1", { name: "ใหม่", amount: 1, day: 2, cat: "บ้าน", active: false });
  addBill(frozen, { name: "ใหม่", amount: 1, day: 2 });
  deleteBill(frozen, "b1");
  assert.deepEqual(frozen, snapshot);
});
