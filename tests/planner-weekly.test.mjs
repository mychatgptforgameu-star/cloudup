import test from "node:test";
import assert from "node:assert/strict";
import { todayIso, weekStart, addDays, thaiDate } from "../planner/util.js";
import {
  feature,
  addItem,
  editItem,
  toggleItem,
  deleteItem,
  moveItem,
  setGoal,
  weekView,
  carryOver,
  onDate,
} from "../planner/features/weekly.js";

const MON = "2026-12-14"; // Monday
const day = (n) => addDays(MON, n);

function freeze(value) {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) freeze(inner);
    Object.freeze(value);
  }
  return value;
}

function sample() {
  return {
    items: [
      { id: "a", iso: day(0), text: "โทรหาลูกค้า", time: "09:00", done: false },
      { id: "b", iso: day(0), text: "จ่ายบิล", time: "", done: true },
      { id: "c", iso: day(2), text: "ประชุมทีม", time: "13:30", done: false },
      { id: "d", iso: day(6), text: "พักผ่อน", time: "", done: false },
    ],
    goals: { [MON]: "ทำงานให้เสร็จ" },
  };
}

test("empty shape", () => {
  assert.deepEqual(feature.empty(), { items: [], goals: {} });
  const a = feature.empty();
  a.items.push({ id: "x" });
  assert.deepEqual(feature.empty(), { items: [], goals: {} });
});

test("normalize repairs and keeps good items", () => {
  const raw = {
    items: [
      { id: "ok", iso: MON, text: " ดี ", time: "08:15", done: 1 },
      { id: "", iso: MON, text: "no id" },
      { id: "x1", iso: "nope", text: "bad iso" },
      { id: "x2", iso: MON, text: 42 },
      { id: "x3", iso: MON },
      { id: "ok", iso: day(1), text: "dup id" },
      null,
      "text",
      { id: "x4", iso: MON, text: "bad time", time: "9:5", done: false },
    ],
    goals: { [MON]: "  เป้า  ", [day(7)]: "next week", "bad": "x", [day(1)]: 7, [day(2)]: "   " },
  };
  const got = feature.normalize(raw);
  assert.deepEqual(got.items.map((i) => i.id), ["ok", "x3", "x4"]);
  assert.deepEqual(got.items[0], { id: "ok", iso: MON, text: "ดี", time: "08:15", done: true });
  assert.deepEqual(got.items[1], { id: "x3", iso: MON, text: "", time: "", done: false });
  assert.equal(got.items[2].time, "");
  assert.deepEqual(got.goals, { [MON]: "เป้า", [day(7)]: "next week" });
  assert.deepEqual(feature.normalize({ items: [], goals: {} }), feature.empty());
});

test("normalize garbage", () => {
  for (const v of [undefined, null, "x", 3, [], {}, { items: "no" }, { items: [], goals: [] }]) {
    assert.deepEqual(feature.normalize(v), feature.empty());
  }
});

test("addItem", () => {
  const data = freeze(sample());
  const next = addItem(data, { iso: day(1), text: "  ออกกำลังกาย ", time: "06:00" });
  assert.equal(next.items.length, 5);
  const added = next.items[4];
  assert.equal(added.text, "ออกกำลังกาย");
  assert.equal(added.iso, day(1));
  assert.equal(added.time, "06:00");
  assert.equal(added.done, false);
  assert.equal(typeof added.id, "string");
  assert.ok(added.id.length > 0);
  assert.deepEqual(addItem(data, { iso: day(1), text: "   " }), feature.normalize(data));
  assert.deepEqual(addItem(data, { iso: "2026-13-01", text: "bad" }), feature.normalize(data));
  assert.deepEqual(addItem(data, {}), feature.normalize(data));
  assert.equal(addItem(data, { iso: day(1), text: "x", time: "99:99" }).items[4].time, "");
});

test("editItem", () => {
  const data = freeze(sample());
  const next = editItem(data, "a", { text: " โทรหาลูกค้าใหม่ ", time: "10:00", iso: day(1) });
  const item = next.items.find((i) => i.id === "a");
  assert.deepEqual(item, { id: "a", iso: day(1), text: "โทรหาลูกค้าใหม่", time: "10:00", done: false });
  assert.deepEqual(editItem(data, "a", { text: "  " }), feature.normalize(data));
  assert.deepEqual(editItem(data, "a", { iso: "bad" }), feature.normalize(data));
  assert.deepEqual(editItem(data, "zzz", { text: "x" }), feature.normalize(data));
  assert.deepEqual(editItem(data, "c", { text: "x", time: "" }).items[2], { id: "c", iso: day(2), text: "x", time: "", done: false });
});

test("toggleItem", () => {
  const data = freeze(sample());
  const on = toggleItem(data, "a");
  assert.equal(on.items[0].done, true);
  assert.equal(on.items[1].done, true);
  const off = toggleItem(on, "b");
  assert.equal(off.items[1].done, false);
  assert.deepEqual(toggleItem(data, "zzz"), feature.normalize(data));
});

test("deleteItem", () => {
  const data = freeze(sample());
  const next = deleteItem(data, "c");
  assert.deepEqual(next.items.map((i) => i.id), ["a", "b", "d"]);
  assert.deepEqual(deleteItem(data, "zzz"), feature.normalize(data));
});

test("moveItem", () => {
  const data = freeze(sample());
  const next = moveItem(data, "a", day(4));
  assert.equal(next.items[0].iso, day(4));
  assert.deepEqual(moveItem(data, "a", "2026-02-30"), feature.normalize(data));
  assert.deepEqual(moveItem(data, "zzz", day(4)), feature.normalize(data));
});

test("setGoal sets, replaces and removes", () => {
  const data = freeze({ items: [], goals: {} });
  const set = setGoal(data, MON, "  อ่านหนังสือ ");
  assert.deepEqual(set.goals, { [MON]: "อ่านหนังสือ" });
  const replaced = setGoal(set, day(3), "ออกกำลังกาย");
  assert.deepEqual(replaced.goals, { [MON]: "ออกกำลังกาย" });
  assert.deepEqual(setGoal(replaced, MON, "   ").goals, {});
  assert.deepEqual(setGoal(data, "bad", "x"), feature.empty());
});

test("weekView shape, order and counts", () => {
  const view = weekView(freeze(sample()), day(3));
  assert.equal(view.start, MON);
  assert.equal(view.days.length, 7);
  assert.deepEqual(view.days.map((d) => d.iso), [0, 1, 2, 3, 4, 5, 6].map(day));
  assert.deepEqual(view.days[0].items.map((i) => i.id), ["a", "b"]); // time first, "" last
  assert.deepEqual(view.days[0].items.map((i) => i.text), ["โทรหาลูกค้า", "จ่ายบิล"]);
  assert.equal(view.days[0].total, 2);
  assert.equal(view.days[0].done, 1);
  assert.equal(view.goal, "ทำงานให้เสร็จ");
  assert.equal(view.days[1].total, 0);
});

test("weekView sorts time first, then text", () => {
  const mixed = freeze({
    items: [
      { id: "1", iso: day(1), text: "ซี", time: "" },
      { id: "2", iso: day(1), text: "ก", time: "10:00" },
      { id: "3", iso: day(1), text: "ข", time: "" },
      { id: "4", iso: day(1), text: "ค", time: "08:00" },
      { id: "5", iso: day(1), text: "ง", time: "10:00" },
    ],
    goals: {},
  });
  assert.deepEqual(weekView(mixed, MON).days[1].items.map((i) => i.id), ["4", "2", "5", "3", "1"]);
});

test("weekView bad input", () => {
  const view = weekView(freeze(feature.empty()), "garbage");
  assert.equal(view.start, weekStart(todayIso()));
  assert.equal(view.goal, "");
});

test("weekView crosses month and year", () => {
  const view = weekView(freeze({ items: [], goals: {} }), "2026-12-30");
  assert.equal(view.start, "2026-12-28");
  assert.equal(view.days[6].iso, "2027-01-03");
  assert.equal(thaiDate(view.days[6].iso), "3 ม.ค. 70");
});

test("carryOver moves only the not-done items of that week", () => {
  const data = freeze(sample());
  const next = carryOver(data, MON, day(7));
  const byId = Object.fromEntries(next.items.map((i) => [i.id, i.iso]));
  assert.equal(byId.a, day(7)); // Mon + 7
  assert.equal(byId.b, day(0)); // done stays
  assert.equal(byId.c, day(9)); // Wed of next week
  assert.equal(byId.d, day(13));
  assert.deepEqual(carryOver(data, "bad", day(7)), feature.normalize(data));
  const other = carryOver(data, day(21), day(28));
  assert.deepEqual(other.items.map((i) => i.iso), data.items.map((i) => i.iso));
});

test("onDate exact output", () => {
  const data = freeze(sample());
  assert.deepEqual(onDate(data, day(0)), [
    { text: "โทรหาลูกค้า", done: false, time: "09:00" },
    { text: "จ่ายบิล", done: true, time: "" },
  ]);
  assert.deepEqual(onDate(data, day(1)), []);
  assert.deepEqual(onDate(data, "bad"), []);
});

test("no input mutation on frozen data", () => {
  const data = freeze(sample());
  const snapshot = JSON.stringify(data);
  addItem(data, { iso: day(1), text: "x" });
  editItem(data, "a", { text: "y", iso: day(2), time: "01:00" });
  toggleItem(data, "a");
  deleteItem(data, "a");
  moveItem(data, "a", day(3));
  setGoal(data, MON, "z");
  weekView(data, day(0));
  carryOver(data, MON, day(7));
  onDate(data, day(0));
  feature.onDate(data, day(0));
  assert.equal(JSON.stringify(data), snapshot);
});

test("feature surface", () => {
  assert.equal(feature.id, "weekly");
  assert.equal(feature.title, "แพลนรายสัปดาห์");
  assert.equal(feature.group, "plan");
  assert.equal(feature.icon, "./planner/art/weekly.webp");
  assert.equal(feature.emoji, "🗓️");
  assert.equal(typeof feature.mount, "function");
  assert.equal(feature.quick.length, 1);
  assert.equal(feature.quick[0].label, "เพิ่มแผนวันนี้");
});

test("quick action opens the sheet on today", async () => {
  let called = null;
  const ctx = {
    store: { get: () => undefined, set: () => true },
    today: () => "2026-12-14",
    sheet: (opts) => {
      called = opts;
      return Promise.resolve(null);
    },
  };
  await feature.quick[0].run(ctx);
  assert.ok(called);
  assert.equal(called.fields.find((f) => f.name === "iso").value, "2026-12-14");
});
