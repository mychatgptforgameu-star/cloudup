import test from "node:test";
import assert from "node:assert/strict";
import {
  feature,
  empty,
  normalize,
  cellValue,
  saved,
  progress,
  addGoal,
  editGoal,
  deleteGoal,
  addDeposit,
  deleteDeposit,
  toggleCell,
  onDate,
  CELL_SIZES,
  EMOJIS,
  shortAmount,
} from "../planner/features/savings.js";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
const snap = (v) => JSON.parse(JSON.stringify(v));

function goal(over = {}) {
  return { id: "g1", name: "เที่ยวทะเล", target: 1000, cells: 0, emoji: "✈️", deposits: [], created: "2026-12-01", ...over };
}
function data1(over = {}) {
  return { goals: [goal(over)] };
}
function dep(id, amount, over = {}) {
  return { id, iso: "2026-12-10", amount, note: "", cell: -1, ...over };
}

test("empty and normalize of garbage", () => {
  assert.deepEqual(empty(), { goals: [] });
  for (const bad of [undefined, null, "garbage", 42, [], {}, { goals: "x" }, { items: [] }]) {
    assert.deepEqual(normalize(bad), { goals: [] });
  }
});

test("normalize keeps good goals and repairs fields", () => {
  const good = data1({ cells: 10, deposits: [dep("d1", 100, { cell: 3 }), dep("d2", -50, { note: "ถอน" })] });
  const normalized = normalize(snap(good));
  assert.equal(normalized.goals.length, 1);
  assert.equal(normalized.goals[0].name, "เที่ยวทะเล");
  assert.equal(normalized.goals[0].deposits.length, 2);
  assert.deepEqual(normalized, snap(good));

  const broken = normalize({
    goals: [
      goal({ id: "keep", name: "  ", cells: 33, emoji: "🍕", created: "bad", deposits: [dep("d1", 5, { cell: 99 }), { id: "d2", amount: "7", iso: "2026-12-10" }, { amount: 9 }] }),
    ],
  });
  assert.equal(broken.goals.length, 1);
  const g = broken.goals[0];
  assert.equal(g.name, "เป้าหมาย");
  assert.equal(g.cells, 0);
  assert.equal(g.emoji, EMOJIS[0]);
  assert.equal(g.created, "");
  assert.deepEqual(g.deposits, [{ id: "d1", iso: "2026-12-10", amount: 5, note: "", cell: -1 }]);
});

test("normalize drops items without id or with wrong types", () => {
  const out = normalize({
    goals: [
      null,
      "x",
      { name: "ไม่มี id", target: 100 },
      { id: "no-target", name: "x" },
      { id: "bad-target", target: "100" },
      { id: "zero-target", target: 0 },
      { id: "ok", target: 10, cells: 10, deposits: [{ id: "cell-ok", amount: 1, iso: "2026-12-10", cell: 9 }] },
    ],
  });
  assert.deepEqual(out.goals.map((g) => g.id), ["ok"]);
  assert.equal(out.goals[0].deposits[0].cell, 9);
});

test("cellValue and saved and progress", () => {
  assert.equal(cellValue({ target: 1000, cells: 10 }), 100);
  assert.equal(cellValue({ target: 1000, cells: 0 }), 0);
  assert.equal(cellValue({ target: 1000, cells: 30 }), 33);
  assert.equal(saved({ deposits: [dep("a", 10.005), dep("b", -0.005)] }), 10);
  assert.equal(progress({ target: 100, deposits: [] }), 0);
  assert.equal(progress({ target: 100, deposits: [dep("a", 50)] }), 50);
  assert.equal(progress({ target: 100, deposits: [dep("a", 500)] }), 100);
  assert.equal(progress({ target: 0, deposits: [dep("a", 5)] }), 0);
});

test("addGoal", () => {
  const base = data1();
  const next = addGoal(base, { name: " บ้าน ", target: 2000000, cells: 100, emoji: "🏠" }, "2026-12-14");
  assert.equal(next.goals.length, 2);
  const added = next.goals[1];
  assert.equal(added.name, "บ้าน");
  assert.equal(added.target, 2000000);
  assert.equal(added.cells, 100);
  assert.equal(added.emoji, "🏠");
  assert.deepEqual(added.deposits, []);
  assert.equal(added.created, "2026-12-14");
  assert.ok(added.id);
  assert.deepEqual(addGoal(base, { name: "  ", target: 5 }), base);
  assert.deepEqual(addGoal(base, { name: "x", target: 0 }), base);
  assert.deepEqual(addGoal(base, { name: "x", target: NaN }), base);
  assert.equal(addGoal(base, { name: "x", target: 5, cells: 7, emoji: "🍕" }, "bad").goals[1].cells, 0);
  assert.equal(addGoal(base, { name: "x", target: 5 }, "bad").goals[1].created, "");
});

test("editGoal changes fields and keeps money when the grid shrinks", () => {
  const base = data1({ cells: 20, deposits: [dep("d1", 100, { cell: 18 }), dep("d2", 100, { cell: 2 })] });
  const edited = editGoal(base, "g1", { name: "ใหม่", target: 2000, cells: 10, emoji: "🚗" });
  const g = edited.goals[0];
  assert.equal(g.name, "ใหม่");
  assert.equal(g.target, 2000);
  assert.equal(g.cells, 10);
  assert.equal(g.emoji, "🚗");
  assert.equal(g.deposits.length, 2);
  assert.equal(g.deposits.find((d) => d.id === "d1").cell, -1);
  assert.equal(g.deposits.find((d) => d.id === "d2").cell, 2);

  const cleared = editGoal(base, "g1", { cells: 0 });
  assert.ok(cleared.goals[0].deposits.every((d) => d.cell === -1));
  assert.equal(cleared.goals[0].name, "เที่ยวทะเล");

  assert.deepEqual(editGoal(base, "missing", { name: "x" }), base);
  const kept = editGoal(base, "g1", { name: "", target: 0 });
  assert.equal(kept.goals[0].name, "เที่ยวทะเล");
  assert.equal(kept.goals[0].target, 1000);
});

test("deleteGoal", () => {
  const base = { goals: [goal({ id: "a" }), goal({ id: "b" })] };
  assert.deepEqual(deleteGoal(base, "a").goals.map((g) => g.id), ["b"]);
  assert.deepEqual(deleteGoal(base, "zzz"), base);
});

test("addDeposit", () => {
  const base = data1();
  const next = addDeposit(base, "g1", { amount: 250.555, iso: "2026-12-09", note: " เงินเดือน " });
  assert.equal(next.goals[0].deposits.length, 1);
  const d = next.goals[0].deposits[0];
  assert.equal(d.amount, 250.56);
  assert.equal(d.iso, "2026-12-09");
  assert.equal(d.note, "เงินเดือน");
  assert.equal(d.cell, -1);
  assert.ok(d.id);

  assert.deepEqual(addDeposit(base, "g1", { amount: 0 }), base);
  assert.deepEqual(addDeposit(base, "g1", { amount: NaN }), base);
  assert.deepEqual(addDeposit(base, "nope", { amount: 5 }), base);
  // missing date falls back to the goal's created day
  assert.equal(addDeposit(base, "g1", { amount: 5 }).goals[0].deposits[0].iso, "2026-12-01");
});

test("deleteDeposit", () => {
  const base = data1({ deposits: [dep("a", 10), dep("b", 20)] });
  assert.deepEqual(deleteDeposit(base, "g1", "a").goals[0].deposits.map((d) => d.id), ["b"]);
  assert.deepEqual(deleteDeposit(base, "g1", "zzz"), base);
  assert.deepEqual(deleteDeposit(base, "zzz", "a"), base);
});

test("toggleCell fills and un-fills", () => {
  const base = data1({ cells: 10 });
  const filled = toggleCell(base, "g1", 3, "2026-12-14");
  const d = filled.goals[0].deposits[0];
  assert.equal(filled.goals[0].deposits.length, 1);
  assert.equal(d.cell, 3);
  assert.equal(d.amount, 100);
  assert.equal(d.note, "ช่อง 4");
  assert.equal(d.iso, "2026-12-14");

  const emptied = toggleCell(filled, "g1", 3, "2026-12-15");
  assert.deepEqual(emptied.goals[0].deposits, []);

  // out-of-range index and no grid leave data unchanged
  assert.deepEqual(toggleCell(base, "g1", 10, "2026-12-14"), base);
  assert.deepEqual(toggleCell(base, "g1", -1, "2026-12-14"), base);
  assert.deepEqual(toggleCell(data1(), "g1", 0, "2026-12-14"), data1());
  assert.deepEqual(toggleCell(base, "nope", 0, "2026-12-14"), base);
});

test("onDate exact text for deposits and withdrawals", () => {
  const base = {
    goals: [
      goal({ id: "a", name: "เที่ยวทะเล", deposits: [dep("d1", 1500, { iso: "2026-12-14" }), dep("d2", -200, { iso: "2026-12-14" }), dep("d3", 9, { iso: "2026-12-13" })] }),
      goal({ id: "b", name: "บ้าน", deposits: [dep("d4", 1000, { iso: "2026-12-14" })] }),
    ],
  };
  assert.deepEqual(onDate(base, "2026-12-14"), [
    { text: "ออม เที่ยวทะเล 1,500 บาท", done: true },
    { text: "ถอน เที่ยวทะเล 200 บาท", done: true },
    { text: "ออม บ้าน 1,000 บาท", done: true },
  ]);
  assert.deepEqual(onDate(base, "2026-12-13"), [{ text: "ออม เที่ยวทะเล 9 บาท", done: true }]);
  assert.deepEqual(onDate(base, "2026-12-01"), []);
  assert.deepEqual(onDate(undefined, "2026-12-14"), []);
});

test("no model function mutates a deep-frozen input", () => {
  const base = snap(data1({ cells: 10, deposits: [dep("d1", 100, { cell: 8, note: "x" })] }));
  const before = JSON.stringify(base);
  deepFreeze(base);
  const out = [
    normalize(base),
    addGoal(base, { name: "n", target: 1, cells: 10 }, "2026-12-14"),
    editGoal(base, "g1", { name: "m", target: 2, cells: 5 }),
    deleteGoal(base, "g1"),
    addDeposit(base, "g1", { amount: 3, iso: "2026-12-14" }),
    deleteDeposit(base, "g1", "d1"),
    toggleCell(base, "g1", 8, "2026-12-14"),
    toggleCell(base, "g1", 1, "2026-12-14"),
    onDate(base, "2026-12-10"),
    cellValue(base.goals[0]),
    saved(base.goals[0]),
    progress(base.goals[0]),
  ];
  assert.equal(JSON.stringify(base), before);
  for (const value of out) if (value && typeof value === "object") assert.notEqual(value, base);
});

test("feature contract and quick action", () => {
  assert.equal(feature.id, "savings");
  assert.equal(feature.title, "ตารางออมเงิน");
  assert.equal(feature.group, "note");
  assert.equal(feature.icon, "./planner/art/savings.webp");
  assert.equal(feature.emoji, "🐷");
  assert.equal(typeof feature.mount, "function");
  assert.deepEqual(feature.empty(), { goals: [] });
  assert.deepEqual(feature.normalize(undefined), { goals: [] });
  assert.deepEqual(feature.normalize("garbage"), { goals: [] });
  assert.deepEqual(feature.onDate(feature.empty(), "2026-12-14"), []);
  assert.equal(feature.quick.length, 1);
  assert.equal(feature.quick[0].label, "หยอดกระปุก");
  assert.equal(typeof feature.quick[0].run, "function");
});

test("shortAmount fits small cells", () => {
  assert.equal(shortAmount(50), "50");
  assert.equal(shortAmount(950), "950");
  assert.equal(shortAmount(1000), "1k");
  assert.equal(shortAmount(1500), "1.5k");
  assert.equal(shortAmount(2000000), "2M");
  assert.equal(shortAmount(NaN), "0");
});
