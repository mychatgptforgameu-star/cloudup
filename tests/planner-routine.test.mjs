import test from "node:test";
import assert from "node:assert/strict";
import {
  feature,
  addHabit,
  editHabit,
  deleteHabit,
  toggleDay,
  isDue,
  streak,
  weekStats,
  dayProgress,
} from "../planner/features/routine.js";

const TODAY = "2026-12-14"; // Monday, weekday 0

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) freeze(value[key]);
  }
  return value;
}

function habit(over = {}) {
  return { id: "h1", name: "ดื่มน้ำ", emoji: "💧", days: [0, 1, 2, 3, 4, 5, 6], log: {}, created: "2026-12-01", ...over };
}

test("empty and normalize", () => {
  assert.deepEqual(feature.empty(), { habits: [] });
  assert.deepEqual(feature.normalize(undefined), { habits: [] });
  assert.deepEqual(feature.normalize("garbage"), { habits: [] });
  assert.deepEqual(feature.normalize({ habits: "no" }), { habits: [] });
  assert.deepEqual(feature.normalize({ habits: [] }), { habits: [] });
});

test("normalize drops bad items and fills defaults", () => {
  const raw = {
    habits: [
      null,
      5,
      { name: "no id" },
      { id: "a", name: 7 },
      { id: "b", name: "  " },
      { id: "c", name: " อ่านหนังสือ ", emoji: null, days: [], log: { "2026-12-14": true, "bad": true, "2026-12-13": 1 }, created: "x" },
      { id: "c", name: "ซ้ำ" },
      { id: "d", name: "วิ่ง", days: [6, 2, 2, 9, -1], emoji: "🏃", log: { "2026-12-14": true } },
    ],
  };
  const got = feature.normalize(raw);
  assert.equal(got.habits.length, 2);
  assert.deepEqual(got.habits[0], { id: "c", name: "อ่านหนังสือ", emoji: "🌱", days: [0, 1, 2, 3, 4, 5, 6], log: { "2026-12-14": true }, created: "" });
  assert.deepEqual(got.habits[1], { id: "d", name: "วิ่ง", emoji: "🏃", days: [2, 6], log: { "2026-12-14": true }, created: "" });
  assert.equal(feature.normalize({ habits: [habit()] }).habits[0].name, "ดื่มน้ำ");
});

test("addHabit: blank name unchanged, empty days means all week", () => {
  const data = { habits: [habit()] };
  assert.deepEqual(addHabit(data, { name: "   " }, TODAY), feature.normalize(data));
  assert.deepEqual(addHabit(data, {}, TODAY), feature.normalize(data));
  const added = addHabit(data, { name: " เดินเล่น ", days: [] }, TODAY);
  assert.equal(added.habits.length, 2);
  const newHabit = added.habits[1];
  assert.equal(newHabit.name, "เดินเล่น");
  assert.deepEqual(newHabit.days, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(newHabit.emoji, "🌱");
  assert.deepEqual(newHabit.log, {});
  assert.equal(newHabit.created, TODAY);
  assert.ok(newHabit.id);
  assert.equal(data.habits.length, 1);
  const withEmoji = addHabit(data, { name: "นอน", emoji: "🛏️", days: [3] }, TODAY);
  assert.equal(withEmoji.habits[1].emoji, "🛏️");
  assert.deepEqual(withEmoji.habits[1].days, [3]);
});

test("editHabit patches one habit only", () => {
  const data = { habits: [habit(), habit({ id: "h2", name: "อ่าน" })] };
  const edited = editHabit(data, "h1", { name: " ดื่มน้ำ 8 แก้ว ", days: [0, 2] });
  assert.equal(edited.habits[0].name, "ดื่มน้ำ 8 แก้ว");
  assert.deepEqual(edited.habits[0].days, [0, 2]);
  assert.equal(edited.habits[1].name, "อ่าน");
  assert.equal(edited.habits[0].emoji, "💧");
  const kept = editHabit(data, "h1", { name: " " });
  assert.equal(kept.habits[0].name, "ดื่มน้ำ");
  assert.deepEqual(edited.habits[0].log, {});
});

test("deleteHabit keeps the others", () => {
  const data = { habits: [habit(), habit({ id: "h2" }), habit({ id: "h3" })] };
  const left = deleteHabit(data, "h2");
  assert.deepEqual(left.habits.map((x) => x.id), ["h1", "h3"]);
  assert.deepEqual(deleteHabit(data, "nope").habits.map((x) => x.id), ["h1", "h2", "h3"]);
});

test("toggleDay sets, removes and refuses future days", () => {
  const data = { habits: [habit()] };
  const set = toggleDay(data, "h1", TODAY, TODAY);
  assert.deepEqual(set.habits[0].log, { [TODAY]: true });
  const removed = toggleDay(set, "h1", TODAY, TODAY);
  assert.deepEqual(removed.habits[0].log, {});
  const future = toggleDay(data, "h1", "2026-12-15", TODAY);
  assert.deepEqual(future, feature.normalize(data));
  const past = toggleDay(data, "h1", "2026-12-10", TODAY);
  assert.deepEqual(past.habits[0].log, { "2026-12-10": true });
  assert.deepEqual(toggleDay(data, "nope", TODAY, TODAY).habits[0].log, {});
});

test("isDue reads the weekday", () => {
  assert.equal(isDue(habit({ days: [0] }), TODAY), true);
  assert.equal(isDue(habit({ days: [6] }), TODAY), false);
  assert.equal(isDue(habit({ days: [0] }), "2026-12-20"), false); // Sunday
  assert.equal(isDue(habit({ days: [6] }), "2026-12-20"), true);
  assert.equal(isDue(habit({ days: [0] }), "bad"), false);
});

test("streak counts consecutive ticked due days, 0 when nothing ticked", () => {
  assert.equal(streak(habit(), TODAY), 0);
  const daily = habit({ log: { "2026-12-12": true, "2026-12-13": true, "2026-12-14": true } });
  assert.equal(streak(daily, TODAY), 3);
  const gap = habit({ log: { "2026-12-11": true, "2026-12-13": true, "2026-12-14": true } });
  assert.equal(streak(gap, TODAY), 2);
  // today due but not ticked -> start yesterday
  const notYet = habit({ log: { "2026-12-12": true, "2026-12-13": true } });
  assert.equal(streak(notYet, TODAY), 2);
  // not-due days are skipped (Thu 17 and Sat 19 not due, Fri 18 and Sun 20 due)
  const odd = habit({ days: [2, 4, 6], log: { "2026-12-16": true, "2026-12-18": true, "2026-12-20": true } });
  assert.equal(streak(odd, "2026-12-20"), 3);
  assert.equal(streak(odd, "2026-12-19"), 2);
  assert.equal(streak(null, TODAY), 0);
});

test("weekStats counts only due days in the Mon-Sun week", () => {
  const data = habit({ days: [0, 2], log: { "2026-12-14": true, "2026-12-16": true, "2026-12-18": true, "2026-12-21": true } });
  assert.deepEqual(weekStats(data, TODAY), { done: 2, due: 2 });
  assert.deepEqual(weekStats(data, "2026-12-16"), { done: 2, due: 2 });
  assert.deepEqual(weekStats(data, "2026-12-22"), { done: 1, due: 2 });
});

test("dayProgress counts across habits", () => {
  const data = {
    habits: [
      habit({ id: "a", days: [0], log: { [TODAY]: true } }),
      habit({ id: "b", days: [0] }),
      habit({ id: "c", days: [1] }),
    ],
  };
  assert.deepEqual(dayProgress(data, TODAY), { done: 1, due: 2 });
  assert.deepEqual(dayProgress(data, "2026-12-15"), { done: 0, due: 1 });
  assert.deepEqual(dayProgress({ habits: [] }, TODAY), { done: 0, due: 0 });
});

test("onDate has the exact shape", () => {
  const data = {
    habits: [
      habit({ id: "a", name: "ดื่มน้ำ", emoji: "💧", days: [0], log: { [TODAY]: true } }),
      habit({ id: "b", name: "อ่าน", emoji: "📖", days: [0] }),
      habit({ id: "c", name: "วิ่ง", emoji: "🏃", days: [1] }),
    ],
  };
  assert.deepEqual(feature.onDate(data, TODAY), [
    { text: "💧 ดื่มน้ำ", done: true },
    { text: "📖 อ่าน", done: false },
  ]);
  assert.deepEqual(feature.onDate(feature.empty(), TODAY), []);
  assert.deepEqual(feature.onDate(data, "bad"), []);
});

test("habit created today with other days is not shown today", () => {
  const data = addHabit({ habits: [] }, { name: "วิ่ง", days: [1] }, TODAY);
  assert.deepEqual(feature.onDate(data, TODAY), []);
  assert.equal(data.habits[0].days.includes(0), false);
  assert.equal(isDue(data.habits[0], TODAY), false);
});

test("no model function mutates its input", () => {
  const data = freeze({
    habits: [habit({ log: { "2026-12-13": true } }), habit({ id: "h2", days: [1, 6] })],
  });
  addHabit(data, { name: "ใหม่", emoji: "🍎", days: [3, 3] }, TODAY);
  editHabit(data, "h1", { name: "เปลี่ยน", days: [0], emoji: "🧘" });
  deleteHabit(data, "h1");
  toggleDay(data, "h1", TODAY, TODAY);
  toggleDay(data, "h2", "2026-12-15", TODAY);
  isDue(data.habits[0], TODAY);
  streak(data.habits[0], TODAY);
  weekStats(data.habits[0], TODAY);
  dayProgress(data, TODAY);
  feature.onDate(data, TODAY);
  feature.normalize(data);
  assert.deepEqual(data.habits[0].log, { "2026-12-13": true });
  assert.equal(data.habits.length, 2);
  assert.deepEqual(data.habits[0].days, [0, 1, 2, 3, 4, 5, 6]);
});

test("feature contract values", () => {
  assert.equal(feature.id, "routine");
  assert.equal(feature.title, "รูทีนเป้าหมายเล็กๆ");
  assert.equal(feature.group, "plan");
  assert.equal(feature.emoji, "🌱");
  assert.equal(feature.icon, "./planner/art/routine.webp");
  assert.equal(typeof feature.mount, "function");
  assert.equal(feature.quick, undefined);
});
