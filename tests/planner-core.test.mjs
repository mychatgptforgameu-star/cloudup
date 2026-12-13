import test from "node:test";
import assert from "node:assert/strict";
import { addDays, weekday, weekStart, dayInMonth, daysInMonth, addMonths, thaiDate, thaiMonth, money, parseMoney, isIso, daysBetween, weekDays } from "../planner/util.js";
import { createStore, STORE_KEY } from "../planner/store.js";
import { FEATURES } from "../planner/registry.js";

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

test("util dates", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(weekday("2026-12-14"), 0); // Monday
  assert.equal(weekday("2026-12-20"), 6); // Sunday
  assert.equal(weekStart("2026-12-20"), "2026-12-14");
  assert.deepEqual(weekDays("2026-12-16")[6], "2026-12-20");
  assert.equal(daysInMonth("2028-02"), 29);
  assert.equal(dayInMonth("2026-04", 31), "2026-04-30");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
  assert.equal(daysBetween("2026-12-01", "2026-12-14"), 13);
  assert.equal(isIso("2026-02-30"), false);
  assert.equal(isIso("2026-02-28"), true);
  assert.equal(thaiDate("2026-12-14"), "14 ธ.ค. 69");
  assert.equal(thaiDate("2026-12-14", true), "14 ธันวาคม 2569");
  assert.equal(thaiMonth("2026-12"), "ธันวาคม 2569");
});

test("util money", () => {
  assert.equal(money(1234), "1,234");
  assert.equal(money(1234.5), "1,234.50");
  assert.equal(parseMoney("1,200.5"), 1200.5);
  assert.equal(parseMoney("฿ 300"), 300);
  assert.ok(Number.isNaN(parseMoney("abc")));
  assert.ok(Number.isNaN(parseMoney("")));
});

test("store persists, copies, exports and imports", () => {
  const s = memStorage();
  const a = createStore(s);
  let seen = [];
  a.subscribe((sec) => seen.push(sec));
  a.set("notes", { items: [{ id: "1" }] });
  const got = a.get("notes");
  got.items.push({ id: "2" });
  assert.equal(a.get("notes").items.length, 1);
  assert.deepEqual(seen, ["notes"]);
  const b = createStore(s);
  assert.equal(b.get("notes").items[0].id, "1");
  const dump = b.exportAll(new Date("2026-12-14T00:00:00Z"));
  assert.equal(dump.app, "cloudup-planner");
  assert.throws(() => b.importAll({ app: "x", sections: {} }), /bad-backup/);
  assert.equal(b.get("notes").items.length, 1);
  b.importAll({ app: "cloudup-planner", v: 1, sections: { bills: { items: [] } } });
  assert.equal(b.get("notes"), undefined);
  assert.ok(JSON.parse(s.getItem(STORE_KEY)).sections.bills);
});

test("store survives broken storage", () => {
  const bad = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
  const st = createStore(bad);
  assert.equal(st.set("x", { a: 1 }), false);
  assert.deepEqual(st.get("x"), { a: 1 });
  const s = memStorage();
  s.setItem(STORE_KEY, "{not json");
  assert.equal(createStore(s).get("x"), undefined);
});

test("every feature honours the contract", () => {
  const ids = new Set();
  for (const f of FEATURES) {
    assert.ok(/^[a-z]+$/.test(f.id), f.id);
    assert.ok(!ids.has(f.id));
    ids.add(f.id);
    assert.ok(["plan", "note", "tab"].includes(f.group), f.id);
    assert.equal(typeof f.title, "string");
    assert.equal(typeof f.emoji, "string");
    assert.equal(f.icon, `./planner/art/${f.id}.webp`);
    const e = f.empty();
    assert.deepEqual(f.normalize(undefined), e, f.id);
    assert.deepEqual(f.normalize("garbage"), e, f.id);
    assert.deepEqual(f.normalize(null), e, f.id);
    assert.deepEqual(f.normalize(JSON.parse(JSON.stringify(e))), e, f.id);
    assert.ok(Array.isArray(f.onDate(e, "2026-12-14")), f.id);
    assert.equal(typeof f.mount, "function");
    if (f.quick) for (const q of f.quick) assert.equal(typeof q.run, "function");
  }
  assert.equal(ids.size, 8);
});
