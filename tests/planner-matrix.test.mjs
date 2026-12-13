import test from "node:test";
import assert from "node:assert/strict";
import {
  QUADRANTS,
  normalize,
  addTask,
  editTask,
  toggleTask,
  moveTask,
  deleteTask,
  clearDone,
  countOpen,
  onDate,
  feature,
} from "../planner/features/matrix.js";

const TODAY = "2026-12-14";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function sample() {
  return {
    tasks: [
      { id: "a1", text: "ส่งรายงาน", q: 1, done: false, due: "2026-12-13", created: "2026-12-10" },
      { id: "b2", text: "อ่านหนังสือ", q: 2, done: false, due: "", created: "2026-12-11" },
      { id: "c3", text: "ทำความสะอาด", q: 1, done: true, due: "2026-12-20", created: "2026-12-12" },
      { id: "d4", text: "ดูซีรีส์", q: 4, done: false, due: "2026-12-16", created: "2026-12-09" },
    ],
  };
}

const snapshot = () => JSON.parse(JSON.stringify(sample()));

test("feature metadata and quadrants", () => {
  assert.equal(feature.id, "matrix");
  assert.equal(feature.title, "ตารางความสำคัญ");
  assert.equal(feature.group, "plan");
  assert.equal(feature.emoji, "🎯");
  assert.equal(feature.icon, "./planner/art/matrix.webp");
  assert.deepEqual(
    QUADRANTS.map((x) => [x.q, x.title, x.sub]),
    [
      [1, "ทำทันที", "ด่วนและสำคัญ"],
      [2, "วางแผนทำ", "สำคัญแต่ไม่ด่วน"],
      [3, "ฝากคนอื่นช่วย", "ด่วนแต่ไม่สำคัญ"],
      [4, "ตัดทิ้งได้", "ไม่ด่วนไม่สำคัญ"],
    ],
  );
  assert.deepEqual(feature.empty(), { tasks: [] });
  assert.equal(feature.quick.length, 1);
  assert.equal(feature.quick[0].label, "เพิ่มงานด่วน");
  assert.equal(typeof feature.quick[0].run, "function");
  assert.equal(typeof feature.mount, "function");
});

test("normalize garbage and missing shapes -> empty", () => {
  for (const raw of [undefined, null, "garbage", 7, [], { tasks: "x" }, {}]) {
    assert.deepEqual(normalize(raw), { tasks: [] });
  }
});

test("normalize drops bad items and fills defaults", () => {
  const raw = {
    tasks: [
      { id: "", text: "no id" },
      { text: "missing id" },
      null,
      "string",
      ["array"],
      { id: "x1", text: 12 },
      { id: "x2", text: "ดี" },
      { id: "x2", text: "ซ้ำ id" },
      { id: "x3", text: "q ผิด", q: "abc", due: "2026-13-01", created: "nope" },
      { id: "x4", text: "q เกิน", q: 99, due: "2026-12-20", created: "2026-12-01", done: 1 },
    ],
  };
  assert.deepEqual(normalize(raw), {
    tasks: [
      { id: "x2", text: "ดี", q: 1, done: false, due: "", created: "" },
      { id: "x3", text: "q ผิด", q: 1, done: false, due: "", created: "" },
      { id: "x4", text: "q เกิน", q: 4, done: true, due: "2026-12-20", created: "2026-12-01" },
    ],
  });
});

test("normalize keeps good data and copies it", () => {
  const raw = deepFreeze(sample());
  assert.deepEqual(normalize(raw), snapshot());
  assert.notEqual(normalize(raw), raw);
});

test("addTask adds with defaults; q is clamped", () => {
  const data = normalize(sample());
  const next = addTask(data, { text: "  งานใหม่  ", q: "9", due: "2026-12-15" }, TODAY);
  assert.equal(next.tasks.length, 5);
  const added = next.tasks[4];
  assert.ok(added.id.length > 0);
  assert.equal(added.text, "งานใหม่");
  assert.equal(added.q, 4);
  assert.equal(added.done, false);
  assert.equal(added.due, "2026-12-15");
  assert.equal(added.created, TODAY);
  assert.equal(addTask(data, { text: "q ว่าง", q: "" }, TODAY).tasks[4].q, 1);
  assert.equal(addTask(data, { text: "q ต่ำ", q: 0 }, TODAY).tasks[4].q, 1);
  assert.equal(addTask(data, { text: "ไม่มี due", q: 2 }, TODAY).tasks[4].due, "");
  assert.equal(addTask(data, { text: "due ผิด", q: 2, due: "xx" }, TODAY).tasks[4].due, "");
});

test("addTask with blank text -> unchanged data", () => {
  const data = normalize(sample());
  for (const input of [{ text: "" }, { text: "   " }, {}, null]) {
    assert.deepEqual(addTask(data, input, TODAY), data);
  }
});

test("editTask patches text, q and due", () => {
  const data = normalize(sample());
  const next = editTask(data, "b2", { text: "อ่านเล่ม 2", q: 3, due: "2026-12-22" });
  const edited = next.tasks.find((t) => t.id === "b2");
  assert.equal(edited.text, "อ่านเล่ม 2");
  assert.equal(edited.q, 3);
  assert.equal(edited.due, "2026-12-22");
  assert.equal(edited.done, false);
  assert.equal(next.tasks.length, 4);
});

test("editTask keeps old values on blank text, clamped q and empty due", () => {
  const data = normalize(sample());
  const next = editTask(data, "a1", { text: "  ", q: 7, due: "" });
  const edited = next.tasks.find((t) => t.id === "a1");
  assert.equal(edited.text, "ส่งรายงาน");
  assert.equal(edited.q, 4);
  assert.equal(edited.due, "");
});

test("editTask unknown id -> unchanged data", () => {
  const data = normalize(sample());
  assert.deepEqual(editTask(data, "zz", { text: "x", q: 2, due: TODAY }), data);
});

test("toggleTask flips done; unknown id unchanged", () => {
  const data = normalize(sample());
  const next = toggleTask(data, "b2");
  assert.equal(next.tasks.find((t) => t.id === "b2").done, true);
  assert.equal(toggleTask(next, "b2").tasks.find((t) => t.id === "b2").done, false);
  assert.equal(toggleTask(data, "c3").tasks.find((t) => t.id === "c3").done, false);
  assert.deepEqual(toggleTask(data, "zz"), data);
});

test("moveTask moves quadrant, clamps, same q and unknown -> unchanged", () => {
  const data = normalize(sample());
  assert.equal(moveTask(data, "b2", 3).tasks.find((t) => t.id === "b2").q, 3);
  assert.equal(moveTask(data, "b2", 0).tasks.find((t) => t.id === "b2").q, 1);
  assert.equal(moveTask(data, "b2", 9).tasks.find((t) => t.id === "b2").q, 4);
  assert.deepEqual(moveTask(data, "b2", 2), data);
  assert.deepEqual(moveTask(data, "b2", "2"), data);
  assert.deepEqual(moveTask(data, "zz", 1), data);
});

test("deleteTask removes one item; unknown id unchanged", () => {
  const data = normalize(sample());
  const next = deleteTask(data, "b2");
  assert.equal(next.tasks.length, 3);
  assert.equal(next.tasks.some((t) => t.id === "b2"), false);
  assert.deepEqual(deleteTask(data, "zz"), data);
});

test("clearDone drops done tasks only", () => {
  const data = normalize(sample());
  const next = clearDone(data);
  assert.deepEqual(
    next.tasks.map((t) => t.id),
    ["a1", "b2", "d4"],
  );
  assert.deepEqual(clearDone(normalize({ tasks: [] })), { tasks: [] });
});

test("countOpen counts open tasks of a quadrant only", () => {
  const data = normalize(sample());
  assert.equal(countOpen(data, 1), 1);
  assert.equal(countOpen(data, "1"), 1);
  assert.equal(countOpen(data, 2), 1);
  assert.equal(countOpen(data, 3), 0);
  assert.equal(countOpen(data, 4), 1);
  assert.equal(countOpen(normalize({ tasks: [] }), 2), 0);
});

test("onDate returns exact text and done for that due day", () => {
  const data = normalize(sample());
  assert.deepEqual(onDate(data, "2026-12-13"), [{ text: "ส่งรายงาน", done: false }]);
  assert.deepEqual(onDate(data, "2026-12-20"), [{ text: "ทำความสะอาด", done: true }]);
  assert.deepEqual(onDate(data, "2026-12-11"), []);
  const dup = normalize({
    tasks: [
      { id: "1", text: "ก", due: "2026-12-15" },
      { id: "2", text: "ข", due: "2026-12-15", done: true },
    ],
  });
  assert.deepEqual(onDate(dup, "2026-12-15"), [
    { text: "ก", done: false },
    { text: "ข", done: true },
  ]);
});

test("no model function mutates a deep-frozen input", () => {
  const frozen = deepFreeze(sample());
  const before = snapshot();
  normalize(frozen);
  addTask(frozen, { text: "ใหม่", q: 1, due: TODAY }, TODAY);
  editTask(frozen, "a1", { text: "แก้", q: 2, due: TODAY });
  toggleTask(frozen, "a1");
  moveTask(frozen, "a1", 3);
  deleteTask(frozen, "a1");
  clearDone(frozen);
  countOpen(frozen, 1);
  onDate(frozen, "2026-12-13");
  assert.deepEqual(frozen, before);
});

test("feature.normalize and feature.onDate follow the contract", () => {
  assert.deepEqual(feature.normalize(undefined), { tasks: [] });
  assert.deepEqual(feature.normalize("garbage"), { tasks: [] });
  assert.deepEqual(feature.onDate(feature.empty(), TODAY), []);
  assert.deepEqual(feature.onDate(feature.normalize(sample()), "2026-12-16"), [{ text: "ดูซีรีส์", done: false }]);
});
