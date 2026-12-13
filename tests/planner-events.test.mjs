import test from "node:test";
import assert from "node:assert/strict";
import {
  EVENT_COLORS,
  addEvent,
  editEvent,
  deleteEvent,
  occursOn,
  eventsOn,
  monthGrid,
  normalize,
  feature,
} from "../planner/features/events.js";

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

function sample() {
  return {
    events: [
      { id: "a1", iso: "2026-12-14", time: "09:30", text: "ไปหาหมอ", color: "#8dbf4e", repeat: "none" },
      { id: "a2", iso: "2026-12-14", time: "", text: "วันเกิดแม่", color: "#f4a7b0", repeat: "yearly" },
      { id: "a3", iso: "2026-12-16", time: "18:00", text: "ประชุม", color: "#9cc9e8", repeat: "weekly" },
    ],
  };
}

test("EVENT_COLORS has the five felt colors", () => {
  assert.equal(EVENT_COLORS.length, 5);
  assert.deepEqual(EVENT_COLORS[0], { value: "#8dbf4e", label: "เขียว" });
  for (const color of EVENT_COLORS) {
    assert.match(color.value, /^#[0-9a-f]{6}$/);
    assert.equal(typeof color.label, "string");
  }
});

test("empty and normalize fall back to a fresh empty object", () => {
  assert.deepEqual(feature.empty(), { events: [] });
  assert.notEqual(feature.empty(), feature.empty());
  for (const bad of [undefined, null, "garbage", 7, {}, { events: "x" }, []]) {
    assert.deepEqual(normalize(bad), { events: [] });
  }
  assert.deepEqual(normalize(sample()), sample());
});

test("normalize drops bad items and fills defaults", () => {
  const fixed = normalize({
    events: [
      { id: "", iso: "2026-12-14", text: "no id" },
      { id: "b1", iso: "2026-02-30", text: "bad iso" },
      { id: "b2", iso: "2026-12-14", text: 5 },
      null,
      "x",
      { id: "b3", iso: "2026-12-15", text: "  keep me  ", time: "25:00", color: "#000000", repeat: "daily" },
      { id: "b4", iso: "2026-12-16", text: "good", time: "08:05", color: "#c9a0dc", repeat: "monthly" },
      { id: "b4", iso: "2026-12-17", text: "duplicate id" },
    ],
  });
  assert.deepEqual(fixed, {
    events: [
      { id: "b3", iso: "2026-12-15", time: "", text: "keep me", color: "#8dbf4e", repeat: "none" },
      { id: "b4", iso: "2026-12-16", time: "08:05", text: "good", color: "#c9a0dc", repeat: "monthly" },
    ],
  });
});

test("addEvent appends a valid event", () => {
  const data = { events: [] };
  const next = addEvent(data, { iso: "2026-12-20", time: "10:15", text: "  กินข้าว  ", color: "#ffd97a", repeat: "weekly" });
  assert.equal(next.events.length, 1);
  const created = next.events[0];
  assert.equal(created.iso, "2026-12-20");
  assert.equal(created.time, "10:15");
  assert.equal(created.text, "กินข้าว");
  assert.equal(created.color, "#ffd97a");
  assert.equal(created.repeat, "weekly");
  assert.equal(typeof created.id, "string");
  assert.ok(created.id.length > 0);
  assert.equal(addEvent(data, { iso: "2026-12-21", text: "อีก" }).events[0].id !== created.id, true);
  assert.equal(addEvent(data, { iso: "2026-12-20", text: "x" }).events[0].time, "");
  assert.equal(addEvent(data, { iso: "2026-12-20", text: "x", color: "#123456", repeat: "hourly" }).events[0].color, "#8dbf4e");
  assert.equal(addEvent(data, { iso: "2026-12-20", text: "x", repeat: "hourly" }).events[0].repeat, "none");
});

test("addEvent leaves the data unchanged on blank text or bad iso", () => {
  const data = sample();
  assert.equal(addEvent(data, { iso: "2026-12-20", text: "   " }), data);
  assert.equal(addEvent(data, { iso: "2026-12-20" }), data);
  assert.equal(addEvent(data, { iso: "2026-13-01", text: "bad month" }), data);
  assert.equal(addEvent(data, { iso: "2026-02-30", text: "bad day" }), data);
  assert.equal(addEvent(data, null), data);
});

test("editEvent rewrites the given fields only", () => {
  const next = editEvent(sample(), "a1", { iso: "2026-12-21", time: "14:00", text: " เลื่อนนัด ", color: "#c9a0dc", repeat: "monthly" });
  const edited = next.events.find((e) => e.id === "a1");
  assert.deepEqual(edited, { id: "a1", iso: "2026-12-21", time: "14:00", text: "เลื่อนนัด", color: "#c9a0dc", repeat: "monthly" });
  assert.equal(next.events.length, 3);
  assert.equal(next.events.find((e) => e.id === "a2").text, "วันเกิดแม่");
});

test("editEvent keeps values on blank text, bad iso or invalid color and ignores unknown ids", () => {
  const data = sample();
  const next = editEvent(data, "a1", { iso: "2026-99-99", text: "  ", color: "red", repeat: "never" });
  assert.deepEqual(next.events.find((e) => e.id === "a1"), data.events[0]);
  assert.equal(editEvent(data, "nope", { text: "x" }), data);
});

test("deleteEvent removes one event", () => {
  const next = deleteEvent(sample(), "a2");
  assert.deepEqual(next.events.map((e) => e.id), ["a1", "a3"]);
  assert.deepEqual(deleteEvent(sample(), "nope").events.length, 3);
});

const base = (iso, repeat) => ({ id: "x", iso, time: "", text: "t", color: "#8dbf4e", repeat });

test("occursOn: none is the same day only and never before the anchor", () => {
  const event = base("2026-12-14", "none");
  assert.equal(occursOn(event, "2026-12-14"), true);
  assert.equal(occursOn(event, "2026-12-15"), false);
  assert.equal(occursOn({ ...event, repeat: "weekly" }, "2026-12-07"), false);
  assert.equal(occursOn(event, "bad"), false);
  assert.equal(occursOn(null, "2026-12-14"), false);
});

test("occursOn yearly matches the month-day and moves Feb 29 to Feb 28", () => {
  const event = base("2028-02-29", "yearly");
  assert.equal(occursOn(event, "2028-02-29"), true);
  assert.equal(occursOn(event, "2029-02-28"), true);
  assert.equal(occursOn(event, "2032-02-29"), true);
  assert.equal(occursOn(event, "2031-02-28"), true);
  assert.equal(occursOn(event, "2028-02-28"), false);
  assert.equal(occursOn(event, "2028-03-29"), false);
  assert.equal(occursOn(base("2026-12-14", "yearly"), "2027-12-14"), true);
  assert.equal(occursOn(base("2026-12-14", "yearly"), "2027-12-15"), false);
});

test("occursOn monthly clamps day 31 to the month length", () => {
  const event = base("2026-01-31", "monthly");
  assert.equal(occursOn(event, "2026-02-28"), true);
  assert.equal(occursOn(event, "2026-04-30"), true);
  assert.equal(occursOn(event, "2026-04-29"), false);
  assert.equal(occursOn(event, "2026-05-31"), true);
  assert.equal(occursOn(base("2026-12-14", "monthly"), "2026-12-14"), true);
  assert.equal(occursOn(base("2026-12-14", "monthly"), "2026-11-14"), false);
});

test("occursOn weekly matches the weekday from the anchor on", () => {
  const event = base("2026-12-14", "weekly"); // Monday
  assert.equal(occursOn(event, "2026-12-14"), true);
  assert.equal(occursOn(event, "2026-12-21"), true);
  assert.equal(occursOn(event, "2026-12-15"), false);
  assert.equal(occursOn(event, "2026-12-07"), false);
});

test("eventsOn sorts all-day first then by time and copies", () => {
  const list = eventsOn(sample(), "2026-12-14");
  assert.deepEqual(list.map((e) => e.text), ["วันเกิดแม่", "ไปหาหมอ"]);
  list[0].text = "changed";
  assert.equal(sample().events[1].text, "วันเกิดแม่");
  assert.equal(eventsOn(sample(), "2026-12-15").length, 0);
  assert.equal(eventsOn({ events: [base("2026-12-16", "weekly"), base("2026-12-14", "none")] }, "2026-12-16").length, 1);
});

test("monthGrid covers six weeks starting Monday", () => {
  const grid = monthGrid("2026-12");
  assert.equal(grid.length, 6);
  assert.equal(grid[0].length, 7);
  assert.equal(grid.flat().length, 42);
  assert.equal(grid[0][0], "2026-11-30");
  assert.equal(grid[0][2], "2026-12-02");
  assert.equal(grid[5][6], "2027-01-10");
  const feb = monthGrid("2027-02");
  assert.equal(feb[0][0], "2027-02-01");
  assert.equal(feb[3][6], "2027-02-28");
  assert.equal(feb[5][6], "2027-03-14");
});

test("onDate returns text, time and done false", () => {
  assert.deepEqual(feature.onDate(sample(), "2026-12-14"), [
    { text: "วันเกิดแม่", time: "", done: false },
    { text: "ไปหาหมอ", time: "09:30", done: false },
  ]);
  assert.deepEqual(feature.onDate({ events: [] }, "2026-12-14"), []);
  assert.deepEqual(feature.onDate(undefined, "2026-12-14"), []);
});

test("no model function mutates its input", () => {
  const data = deepFreeze(sample());
  const before = JSON.stringify(data);
  addEvent(data, { iso: "2026-12-30", time: "07:00", text: "new" });
  addEvent(data, { iso: "bad", text: "x" });
  editEvent(data, "a1", { iso: "2026-12-31", text: "x" });
  deleteEvent(data, "a3");
  eventsOn(data, "2026-12-14");
  occursOn(data.events[0], "2026-12-14");
  monthGrid("2027-02");
  feature.onDate(data, "2026-12-16");
  feature.normalize(data);
  assert.equal(JSON.stringify(data), before);
  assert.deepEqual(normalize(deepFreeze({ events: [{ id: "z", iso: "2026-12-14", text: "t" }] })).events.length, 1);
});
