import test from "node:test";
import assert from "node:assert/strict";
import {
  insertAt,
  continueList,
  caretInCheckbox,
  isDirty,
  sessionRefsToDelete,
  dateLabel,
  openEditor,
} from "../planner/features/diary-editor.js";
import { MOODS, BGS, INK, SIZES, ALIGNS } from "../planner/features/diary-const.js";

test("insertAt inserts at the caret and reports the new caret", () => {
  assert.deepEqual(insertAt("hello", 2, 2, "XX"), { text: "heXXllo", caret: 4 });
  assert.deepEqual(insertAt("hello", 0, 0, "😀"), { text: "😀hello", caret: 2 });
  assert.deepEqual(insertAt("hello", 5, 5, "!"), { text: "hello!", caret: 6 });
  assert.deepEqual(insertAt("", 0, 0, "ก"), { text: "ก", caret: 1 });
});

test("insertAt replaces a selection, swaps a reversed range and clamps", () => {
  assert.deepEqual(insertAt("hello", 4, 2, "-"), { text: "he-o", caret: 3 });
  assert.deepEqual(insertAt("hello", 99, 99, "!"), { text: "hello!", caret: 6 });
  assert.deepEqual(insertAt("hello", -3, 0, ">"), { text: ">hello", caret: 1 });
  assert.deepEqual(insertAt("hello", NaN, NaN, "?"), { text: "?hello", caret: 1 });
  assert.deepEqual(insertAt(undefined, 0, 0, "x"), { text: "x", caret: 1 });
});

test("continueList keeps the bullet family and moves the caret after the prefix", () => {
  assert.deepEqual(continueList("• หนึ่ง", 7), { text: "• หนึ่ง\n• ", caret: 10 });
  assert.deepEqual(continueList("• ก\n• ข", 7), { text: "• ก\n• ข\n• ", caret: 10 });
  assert.deepEqual(continueList("• one two", 4), { text: "• on\n• e two", caret: 7 });
});

test("continueList uses an open check for both check kinds", () => {
  assert.deepEqual(continueList("☐ กินข้าว", 9), { text: "☐ กินข้าว\n☐ ", caret: 12 });
  assert.deepEqual(continueList("☑ ทำแล้ว", 8), { text: "☑ ทำแล้ว\n☐ ", caret: 11 });
  assert.deepEqual(continueList("• ก\n☐ ข", 7), { text: "• ก\n☐ ข\n☐ ", caret: 10 });
});

test("continueList drops the prefix on an empty item and returns null off lists", () => {
  assert.deepEqual(continueList("• ก\n• ", 5), { text: "• ก\n", caret: 4 });
  assert.deepEqual(continueList("☐ ", 2), { text: "", caret: 0 });
  assert.equal(continueList("ข้อความ", 3), null);
  assert.equal(continueList("", 0), null);
  assert.equal(continueList("a\nb", 3), null);
});

test("caretInCheckbox finds the line only in its first 2 characters", () => {
  assert.equal(caretInCheckbox("☐ กินข้าว", 0), 0);
  assert.equal(caretInCheckbox("☐ กินข้าว", 1), 0);
  assert.equal(caretInCheckbox("☐ กินข้าว", 2), 0);
  assert.equal(caretInCheckbox("☐ กินข้าว", 3), -1);
  assert.equal(caretInCheckbox("a\n☑ เสร็จ", 2), 1);
  assert.equal(caretInCheckbox("• bullet", 0), -1);
  assert.equal(caretInCheckbox("", 0), -1);
  assert.equal(caretInCheckbox("☐ x", 99), -1);
});

test("isDirty compares snapshots by JSON", () => {
  const base = { title: "a", body: "b", tags: ["x"] };
  assert.equal(isDirty(base, { title: "a", body: "b", tags: ["x"] }), false);
  assert.equal(isDirty(base, { title: "a", body: "c", tags: ["x"] }), true);
  assert.equal(isDirty(null, undefined), false);
  assert.equal(isDirty(null, { a: 1 }), true);
});

test("sessionRefsToDelete removes everything on discard", () => {
  const original = { media: [{ id: "a", kind: "image", ref: "m_old" }] };
  const draft = { media: [{ id: "a", kind: "image", ref: "m_old" }, { id: "b", kind: "image", ref: "m_new" }] };
  assert.deepEqual(sessionRefsToDelete(original, draft, ["m_new"], false), ["m_new"]);
  assert.deepEqual(sessionRefsToDelete(original, draft, [], false), []);
  assert.deepEqual(sessionRefsToDelete(original, draft, ["m_new", "m_new", ""], false), ["m_new"]);
});

test("sessionRefsToDelete on save removes dropped originals and unused session refs", () => {
  const original = {
    media: [
      { id: "a", kind: "image", ref: "m_old" },
      { id: "b", kind: "drawing", ref: "m_keep" },
      { id: "s", kind: "sticker", ref: "heart" },
    ],
  };
  const draft = {
    media: [
      { id: "b", kind: "drawing", ref: "m_keep" },
      { id: "c", kind: "image", ref: "m_new" },
      { id: "s", kind: "sticker", ref: "star" },
    ],
  };
  assert.deepEqual(sessionRefsToDelete(original, draft, ["m_new", "m_gone"], true), ["m_old", "m_gone"]);
  assert.deepEqual(sessionRefsToDelete(original, draft, ["m_new"], true), ["m_old"]);
  assert.deepEqual(sessionRefsToDelete(null, draft, [], true), []);
});

test("dateLabel gives the owner's screenshot date form", () => {
  assert.deepEqual(dateLabel("2026-12-13"), { day: "13", month: "ธ.ค., 2569" });
  assert.deepEqual(dateLabel("2027-01-01"), { day: "1", month: "ม.ค., 2570" });
  assert.equal(dateLabel("bad") .day, String(new Date().getDate()));
});

test("editor constants still line up with the const module", () => {
  assert.deepEqual(MOODS.map((m) => m.value), ["happy", "good", "meh", "sad", "angry"]);
  assert.equal(BGS.length, 10);
  assert.equal(INK.length, 6);
  assert.deepEqual(SIZES.map((s) => s.px), [15, 17, 21]);
  assert.deepEqual(ALIGNS.map((a) => a.value), ["left", "center", "right"]);
});

test("openEditor is exported as a function", () => {
  assert.equal(typeof openEditor, "function");
});
