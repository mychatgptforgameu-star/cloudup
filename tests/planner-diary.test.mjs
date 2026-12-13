import test from "node:test";
import assert from "node:assert/strict";
import {
  feature,
  empty,
  normalize,
  newEntry,
  saveEntry,
  deleteEntry,
  sortedEntries,
  search,
  byTag,
  allTags,
  preview,
  toggleChecklistLine,
  applyListPrefix,
  lineIndexAt,
  mediaRefs,
  onDate,
} from "../planner/features/diary.js";
import { MOODS, BGS, INK, SIZES, ALIGNS, DEFAULT_STYLE, STICKERS } from "../planner/features/diary-const.js";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}
function at(iso, hh = 10, mm = 0) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
}
function entry(id, iso, extra = {}) {
  return {
    id,
    iso,
    title: "",
    body: "",
    mood: "good",
    bg: "cream",
    style: { size: "s", color: "#2f5d9e", bold: true, align: "right" },
    tags: [],
    media: [],
    created: at("2026-12-01"),
    updated: at("2026-12-01"),
    ...extra,
  };
}
function data(...entries) {
  return { entries };
}
const FIXTURE = () =>
  deepFreeze(
    data(
      entry("a", "2026-12-14", { title: "วันดี", body: "• ซื้อนม\n☐ โทรหาช่าง", tags: ["บ้าน", "งาน"], updated: at("2026-12-14", 9) }),
      entry("b", "2026-12-13", { title: "Hello world", body: "hello\n☑ done", tags: ["งาน"], updated: at("2026-12-13", 8) }),
      entry("c", "2026-12-02", { body: "☑ กินข้าว", tags: ["บ้าน"], updated: at("2026-12-02") }),
    ),
  );
const MEDIA_OK = { id: "m_x", kind: "image", ref: "m_x" };
const STICKER_OK = { id: "m_s", kind: "sticker", ref: "heart" };

test("constants the model relies on", () => {
  assert.ok(MOODS.some((m) => m.value === "meh"));
  assert.ok(BGS.some((b) => b.value === "blue"));
  assert.ok(INK.some((c) => c.value === "#4a3a33"));
  assert.ok(SIZES.some((s) => s.value === "m"));
  assert.ok(ALIGNS.some((a) => a.value === "left"));
  assert.deepEqual(DEFAULT_STYLE, { size: "m", color: "#4a3a33", bold: false, align: "left" });
  assert.ok(STICKERS.some((s) => s.name === "heart"));
});

test("empty gives a fresh entries container", () => {
  assert.deepEqual(empty(), { entries: [] });
  assert.deepEqual(feature.empty(), { entries: [] });
  assert.notEqual(empty(), empty());
});

test("normalize returns empty for garbage", () => {
  for (const bad of [undefined, null, "garbage", 5, [], { entries: "x" }, { entries: 3 }]) {
    assert.deepEqual(normalize(bad), { entries: [] });
  }
});

test("normalize keeps good entries untouched and drops unrepairable ones", () => {
  const raw = deepFreeze({
    entries: [
      entry("ok", "2026-12-05", { tags: ["บ้าน"], media: [MEDIA_OK, STICKER_OK] }),
      { title: "ไม่มี id", iso: "2026-12-05" },
      { id: 7, iso: "2026-12-05" },
      { id: "noiso", iso: "2026-02-30" },
      { id: "noiso2", iso: "20261205" },
      "ขยะ",
      null,
    ],
  });
  const out = normalize(raw);
  assert.equal(out.entries.length, 1);
  assert.deepEqual(out.entries[0], {
    id: "ok",
    iso: "2026-12-05",
    title: "",
    body: "",
    mood: "good",
    bg: "cream",
    style: { size: "s", color: "#2f5d9e", bold: true, align: "right" },
    tags: ["บ้าน"],
    media: [MEDIA_OK, STICKER_OK],
    created: at("2026-12-01"),
    updated: at("2026-12-01"),
  });
});

test("normalize repairs every invalid field to its default", () => {
  const out = normalize({
    entries: [
      {
        id: "fix",
        iso: "2026-12-14",
        title: "  " + "ก".repeat(200) + "  ",
        body: 42,
        mood: "weird",
        bg: "red",
        style: { size: "x", color: "red", bold: "yes", align: "up" },
        tags: "no",
        media: "no",
        created: "x",
        updated: null,
      },
    ],
  });
  const e = out.entries[0];
  assert.equal(e.title, "ก".repeat(120));
  assert.equal(e.body, "");
  assert.equal(e.mood, "meh");
  assert.equal(e.bg, "blue");
  assert.deepEqual(e.style, DEFAULT_STYLE);
  assert.deepEqual(e.tags, []);
  assert.deepEqual(e.media, []);
  assert.equal(e.created, 0);
  assert.equal(e.updated, 0);
  const blankId = normalize({ entries: [{ id: "", iso: "2026-12-14" }] });
  assert.equal(blankId.entries.length, 1);
});

test("normalize cleans tags and media items", () => {
  const out = normalize({
    entries: [
      entry("t", "2026-12-14", {
        tags: ["  บ้าน  ", "บ้าน", "", "   ", 5, null, "ก".repeat(30), "a", "b", "c", "d", "e", "f", "g", "h"],
        media: [
          { id: "m1", kind: "audio", ref: "m1", dur: 3.5 },
          { id: "m2", kind: "audio", ref: "m2" },
          { id: "m3", kind: "audio", ref: "m3", dur: -1 },
          { id: "m4", kind: "sticker", ref: "nope" },
          { id: "m5", kind: "video", ref: "m5" },
          { kind: "image", ref: "m6" },
          { id: "m7", kind: "image" },
          { id: "m8", kind: "drawing", ref: "m8" },
          "ขยะ",
          null,
        ],
      }),
    ],
  });
  const e = out.entries[0];
  assert.equal(e.tags.length, 10);
  assert.equal(e.tags[0], "บ้าน");
  assert.equal(e.tags[1], "ก".repeat(20));
  assert.deepEqual(e.tags.slice(2), ["a", "b", "c", "d", "e", "f", "g", "h"]);
  assert.deepEqual(e.media, [
    { id: "m1", kind: "audio", ref: "m1", dur: 3.5 },
    { id: "m2", kind: "audio", ref: "m2" },
    { id: "m3", kind: "audio", ref: "m3" },
    { id: "m8", kind: "drawing", ref: "m8" },
  ]);
});

test("normalize keeps the first of duplicate ids", () => {
  const out = normalize({ entries: [entry("dup", "2026-12-14", { title: "แรก" }), entry("dup", "2026-12-13", { title: "สอง" })] });
  assert.equal(out.entries.length, 1);
  assert.equal(out.entries[0].title, "แรก");
});

test("newEntry is a fresh blank entry with defaults", () => {
  const e = newEntry("2026-12-14", 111);
  assert.match(e.id, /^d_/);
  assert.equal(e.iso, "2026-12-14");
  assert.equal(e.title, "");
  assert.equal(e.body, "");
  assert.equal(e.mood, "meh");
  assert.equal(e.bg, "blue");
  assert.deepEqual(e.style, DEFAULT_STYLE);
  assert.notEqual(e.style, DEFAULT_STYLE);
  assert.deepEqual(e.tags, []);
  assert.deepEqual(e.media, []);
  assert.equal(e.created, 111);
  assert.equal(e.updated, 111);
  assert.notEqual(newEntry("2026-12-14", 111).id, e.id);
});

test("saveEntry inserts a new entry", () => {
  const base = data();
  const now = at("2026-12-14", 12);
  const fresh = newEntry("2026-12-14", now);
  fresh.title = "  ทริปทะเล  ";
  fresh.body = "สนุกมาก";
  fresh.tags = [" เที่ยว "];
  const out = saveEntry(base, fresh, now);
  assert.equal(out.entries.length, 1);
  const e = out.entries[0];
  assert.equal(e.id, fresh.id);
  assert.equal(e.title, "ทริปทะเล");
  assert.equal(e.body, "สนุกมาก");
  assert.deepEqual(e.tags, ["เที่ยว"]);
  assert.equal(e.created, now);
  assert.equal(e.updated, now);
});

test("saveEntry replaces by id, keeps created and sets updated", () => {
  const now = at("2026-12-15", 7);
  const edited = { ...FIXTURE().entries[1], title: "แก้แล้ว", mood: "happy", updated: 1 };
  const out = saveEntry(FIXTURE(), edited, now);
  assert.equal(out.entries.length, 3);
  const e = out.entries.find((x) => x.id === "b");
  assert.equal(e.title, "แก้แล้ว");
  assert.equal(e.mood, "happy");
  assert.equal(e.created, at("2026-12-01"));
  assert.equal(e.updated, now);
  assert.equal(out.entries.find((x) => x.id === "a").title, "วันดี");
});

test("saveEntry does not save a fully blank entry", () => {
  const base = FIXTURE();
  const now = at("2026-12-14", 12);
  for (const blank of [{ title: "", body: "" }, { title: "   ", body: "\n\n  " }, { title: "  ", body: "", media: [] }]) {
    assert.deepEqual(saveEntry(base, { ...newEntry("2026-12-14", now), ...blank }, now), normalize(base));
  }
  const withMedia = { ...newEntry("2026-12-14", now), media: [MEDIA_OK] };
  assert.equal(saveEntry(base, withMedia, now).entries.length, 4);
});

test("saveEntry falls back to the old iso and keeps a string id", () => {
  const now = at("2026-12-15", 7);
  const out = saveEntry(FIXTURE(), { ...FIXTURE().entries[1], iso: "bad", body: "x" }, now);
  assert.equal(out.entries.find((x) => x.id === "b").iso, "2026-12-13");
  const fresh = saveEntry(data(), { id: "raw", title: "t" }, now);
  assert.equal(fresh.entries[0].iso, "2026-12-15");
});

test("deleteEntry removes one id only", () => {
  assert.deepEqual(
    deleteEntry(FIXTURE(), "b").entries.map((e) => e.id),
    ["a", "c"],
  );
  assert.equal(deleteEntry(FIXTURE(), "zzz").entries.length, 3);
});

test("sortedEntries is iso desc then updated desc", () => {
  const out = sortedEntries(
    data(
      entry("old", "2026-12-01"),
      entry("new", "2026-12-20"),
      entry("late", "2026-12-10", { updated: at("2026-12-12") }),
      entry("early", "2026-12-10", { updated: at("2026-12-11") }),
    ),
  );
  assert.deepEqual(
    out.map((e) => e.id),
    ["new", "late", "early", "old"],
  );
  assert.deepEqual(sortedEntries("garbage"), []);
});

test("search matches Thai and English case-insensitively, tags too, blank gives all", () => {
  assert.deepEqual(
    search(FIXTURE().entries, "HELLO").map((e) => e.id),
    ["b"],
  );
  assert.deepEqual(
    search(FIXTURE().entries, "ซื้อ").map((e) => e.id),
    ["a"],
  );
  assert.deepEqual(
    search(FIXTURE().entries, "งาน").map((e) => e.id),
    ["a", "b"],
  );
  assert.equal(search(FIXTURE().entries, "").length, 3);
  assert.equal(search(FIXTURE().entries, "   ").length, 3);
  assert.deepEqual(search(FIXTURE().entries, "ไม่มีคำนี้"), []);
  assert.deepEqual(search("garbage", ""), []);
});

test("byTag filters exactly, blank gives all", () => {
  assert.deepEqual(
    byTag(FIXTURE().entries, "บ้าน").map((e) => e.id),
    ["a", "c"],
  );
  assert.deepEqual(byTag(FIXTURE().entries, " บ้าน "), byTag(FIXTURE().entries, "บ้าน"));
  assert.equal(byTag(FIXTURE().entries, "").length, 3);
  assert.deepEqual(byTag(FIXTURE().entries, "บ้า"), []);
  assert.deepEqual(byTag("garbage", "x"), []);
});

test("allTags are unique and in Thai locale order", () => {
  assert.deepEqual(allTags(FIXTURE()), ["งาน", "บ้าน"]);
  assert.deepEqual(allTags(data(entry("d", "2026-12-14", { tags: ["ข", "ก", "ข"] }))), ["ก", "ข"]);
  assert.deepEqual(allTags(undefined), []);
});

test("preview takes the first non-blank line without a prefix, cut at 60", () => {
  assert.equal(preview({ body: "บรรทัดแรก\nบรรทัดสอง" }), "บรรทัดแรก");
  assert.equal(preview({ body: "• bullet\n☐ check\n☑ done" }), "bullet");
  assert.equal(preview({ body: "\n   \n☑ ข้อที่สาม" }), "ข้อที่สาม");
  assert.equal(preview({ body: "" }), "");
  assert.equal(preview({}), "");
  assert.equal(preview(null), "");
  const long = "ก".repeat(80);
  assert.equal(preview({ body: long }), "ก".repeat(60) + "…");
  assert.equal(preview({ body: "ก".repeat(60) }), "ก".repeat(60));
});

test("applyListPrefix adds, removes and replaces, out-of-range untouched", () => {
  assert.equal(applyListPrefix("หนึ่ง\nสอง", 0, "bullet"), "• หนึ่ง\nสอง");
  assert.equal(applyListPrefix("หนึ่ง\nสอง", 1, "check"), "หนึ่ง\n☐ สอง");
  assert.equal(applyListPrefix("• หนึ่ง\nสอง", 0, "bullet"), "หนึ่ง\nสอง");
  assert.equal(applyListPrefix("☐ หนึ่ง", 0, "check"), "หนึ่ง");
  assert.equal(applyListPrefix("☑ หนึ่ง", 0, "check"), "หนึ่ง");
  assert.equal(applyListPrefix("☑ หนึ่ง", 0, "bullet"), "• หนึ่ง");
  assert.equal(applyListPrefix("• หนึ่ง", 0, "check"), "☐ หนึ่ง");
  assert.equal(applyListPrefix("หนึ่ง\nสอง", 5, "bullet"), "หนึ่ง\nสอง");
  assert.equal(applyListPrefix("หนึ่ง\nสอง", -1, "check"), "หนึ่ง\nสอง");
});

test("toggleChecklistLine flips both ways on that line only", () => {
  assert.equal(toggleChecklistLine("one\n☐ two\nthree", 1), "one\n☑ two\nthree");
  assert.equal(toggleChecklistLine("☑ เดิม", 0), "☐ เดิม");
  assert.equal(toggleChecklistLine("plain", 0), "☑ plain");
  assert.equal(toggleChecklistLine("• bullet", 0), "☑ • bullet");
  assert.equal(toggleChecklistLine("a\nb", 9), "a\nb");
});

test("lineIndexAt counts newlines before the clamped caret", () => {
  assert.equal(lineIndexAt("a\nb", 0), 0);
  assert.equal(lineIndexAt("a\nb", 1), 0);
  assert.equal(lineIndexAt("a\nb", 2), 1);
  assert.equal(lineIndexAt("a\nb\nc", 99), 2);
  assert.equal(lineIndexAt("a\nb", -5), 0);
  assert.equal(lineIndexAt("a\nb", 3.7), 1);
  assert.equal(lineIndexAt("", 0), 0);
});

test("mediaRefs gives non-sticker refs only", () => {
  const e = entry("m", "2026-12-14", { media: [MEDIA_OK, STICKER_OK, { id: "m_z", kind: "drawing", ref: "m_z" }] });
  assert.deepEqual(mediaRefs(e), ["m_x", "m_z"]);
  assert.deepEqual(mediaRefs({}), []);
  assert.deepEqual(mediaRefs(null), []);
});

test("onDate returns exact text, with preview and heading fallbacks", () => {
  assert.deepEqual(onDate(FIXTURE(), "2026-12-14"), [{ text: "ไดอารี่: วันดี" }]);
  assert.deepEqual(onDate(FIXTURE(), "2026-12-02"), [{ text: "ไดอารี่: กินข้าว" }]);
  assert.deepEqual(onDate(data(entry("x", "2026-12-03")), "2026-12-03"), [{ text: "ไดอารี่: ไม่มีหัวข้อ" }]);
  assert.deepEqual(onDate(FIXTURE(), "2026-12-31"), []);
  assert.deepEqual(onDate(undefined, "2026-12-14"), []);
});

test("every model function runs on a deep-frozen input without mutating it", () => {
  const base = FIXTURE();
  const before = JSON.stringify(base);
  assert.equal(normalize(base).entries.length, 3);
  assert.equal(saveEntry(base, { ...base.entries[0], title: "ใหม่" }, 1).entries.length, 3);
  assert.equal(deleteEntry(base, "a").entries.length, 2);
  assert.ok(Array.isArray(sortedEntries(base)));
  assert.ok(Array.isArray(search(base.entries, "ก")));
  assert.ok(Array.isArray(byTag(base.entries, "บ้าน")));
  assert.ok(Array.isArray(allTags(base)));
  assert.equal(preview(base.entries[1]), "hello");
  assert.equal(toggleChecklistLine(base.entries[1].body, 1), "hello\n☐ done");
  assert.equal(applyListPrefix(base.entries[1].body, 0, "bullet"), "• hello\n☑ done");
  assert.equal(lineIndexAt(base.entries[0].body, 3), 0);
  assert.ok(Array.isArray(mediaRefs(base.entries[0])));
  assert.ok(Array.isArray(onDate(base, "2026-12-14")));
  assert.equal(JSON.stringify(base), before);
});

test("feature surface and quick run", async () => {
  assert.equal(feature.id, "diary");
  assert.equal(feature.title, "ไดอารี่");
  assert.equal(feature.group, "note");
  assert.equal(feature.icon, "./planner/art/diary.webp");
  assert.equal(feature.emoji, "📔");
  assert.equal(feature.quick.length, 1);
  assert.equal(feature.quick[0].label, "เขียนไดอารี่");
  assert.equal(typeof feature.mount, "function");
  assert.equal(typeof feature.mount({}, {}), "function");
  const section = data();
  const ctx = { store: { get: () => section, set: () => true } };
  await feature.quick[0].run(ctx);
  assert.ok(section);
});
