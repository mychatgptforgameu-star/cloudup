import test from "node:test";
import assert from "node:assert/strict";
import { mountList, requestNew, consumePending, groupByMonth, cardInfo } from "../planner/features/diary-list.js";
import { feature } from "../planner/features/diary.js";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}
function entry(id, iso, extra = {}) {
  return {
    id,
    iso,
    title: "",
    body: "",
    mood: "good",
    bg: "cream",
    style: { size: "m", color: "#4a3a33", bold: false, align: "left" },
    tags: [],
    media: [],
    created: 1,
    updated: 1,
    ...extra,
  };
}
function ctx() {
  const section = { entries: [] };
  return { store: { get: () => section, set: () => true } };
}
const reset = () => consumePending();

test("module exports and imports cleanly in node", () => {
  assert.equal(typeof mountList, "function");
  assert.equal(typeof requestNew, "function");
  assert.equal(typeof consumePending, "function");
  assert.equal(typeof groupByMonth, "function");
  assert.equal(typeof cardInfo, "function");
  assert.equal(typeof feature.mount, "function");
});

test("groupByMonth groups by month key with a Thai title, keeping the given order", () => {
  const rows = [
    entry("a", "2026-12-14", { title: "หนึ่ง" }),
    entry("b", "2026-12-02", { title: "สอง" }),
    entry("c", "2026-11-30", { title: "สาม" }),
  ];
  const groups = groupByMonth(rows);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, "2026-12");
  assert.equal(groups[0].title, "ธันวาคม 2569");
  assert.deepEqual(groups[0].entries.map((e) => e.id), ["a", "b"]);
  assert.equal(groups[1].key, "2026-11");
  assert.equal(groups[1].title, "พฤศจิกายน 2569");
  assert.deepEqual(groups[1].entries.map((e) => e.id), ["c"]);
});

test("groupByMonth skips garbage and never mutates its input", () => {
  const rows = deepFreeze([entry("a", "2026-12-14"), null, "ขยะ", { title: "no iso" }, entry("b", "2026-12-13")]);
  const before = JSON.stringify(rows);
  const groups = groupByMonth(rows);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].entries.length, 2);
  assert.equal(JSON.stringify(rows), before);
  assert.deepEqual(groupByMonth([]), []);
  assert.deepEqual(groupByMonth("garbage"), []);
});

test("cardInfo gives the date block, title, preview and media counts", () => {
  const info = cardInfo(
    entry("a", "2026-12-14", {
      title: "ทริปทะเล",
      body: "• ไปหาด\n☐ พับเสื้อ",
      tags: ["เที่ยว"],
      media: [
        { id: "m1", kind: "image", ref: "m1" },
        { id: "m2", kind: "drawing", ref: "m2" },
        { id: "m3", kind: "audio", ref: "m3", dur: 4 },
        { id: "m4", kind: "sticker", ref: "heart" },
      ],
    }),
  );
  assert.equal(info.day, 14);
  assert.equal(info.weekday, "จ.");
  assert.equal(info.title, "ทริปทะเล");
  assert.equal(info.preview, "ไปหาด");
  assert.deepEqual(info.mediaCounts, { image: 2, audio: 1 });
  assert.equal(info.thumb, "m1");
});

test("cardInfo defaults: no title, no preview, no media, single-digit day", () => {
  const info = cardInfo(entry("b", "2026-12-05"));
  assert.equal(info.day, 5);
  assert.equal(info.weekday, "ส.");
  assert.equal(info.title, "");
  assert.equal(info.preview, "");
  assert.deepEqual(info.mediaCounts, { image: 0, audio: 0 });
  assert.equal(info.thumb, null);
  const blank = cardInfo({});
  assert.equal(blank.day, 0);
  assert.equal(blank.weekday, "");
  assert.deepEqual(cardInfo(null).mediaCounts, { image: 0, audio: 0 });
});

test("requestNew sets the pending flag when no list is mounted, consumePending clears it", () => {
  reset();
  assert.equal(consumePending(), false);
  requestNew();
  assert.equal(consumePending(), true);
  assert.equal(consumePending(), false);
});

test("requestNew on a mounted list opens at once, so the flag stays clear", () => {
  reset();
  const unmount = mountList({}, ctx());
  unmount();
  reset();
  const off = mountList({}, ctx());
  requestNew({});
  assert.equal(consumePending(), false);
  off();
  requestNew();
  assert.equal(consumePending(), true);
  reset();
});

test("mountList opens a pending new entry after mount and unmount is safe twice", () => {
  reset();
  requestNew();
  const unmount = mountList({}, ctx());
  assert.equal(consumePending(), false);
  unmount();
  unmount();
  requestNew();
  assert.equal(consumePending(), true);
  reset();
});
