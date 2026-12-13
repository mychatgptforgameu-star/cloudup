import test from "node:test";
import assert from "node:assert/strict";
import {
  STATUSES,
  empty,
  normalize,
  addBook,
  editBook,
  deleteBook,
  logReading,
  setStatus,
  setRating,
  progress,
  stats,
  feature,
} from "../planner/features/reading.js";

const DAY = "2026-12-14";

function sample() {
  return {
    books: [
      {
        id: "b1",
        title: "한국 소설",
        author: "ผู้แต่ง",
        pages: 300,
        page: 120,
        status: "reading",
        rating: 3,
        started: "2026-12-01",
        finished: "",
        note: "สนุก",
        sessions: [{ iso: "2026-12-13", pages: 20 }],
      },
      {
        id: "b2",
        title: "เล่มจบแล้ว",
        author: "",
        pages: 100,
        page: 100,
        status: "done",
        rating: 5,
        started: "2026-11-01",
        finished: "2026-12-02",
        note: "",
        sessions: [{ iso: "2026-12-02", pages: 30 }],
      },
    ],
  };
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

test("STATUSES keeps the three ids and Thai labels", () => {
  assert.deepEqual(STATUSES, [
    { id: "reading", label: "กำลังอ่าน" },
    { id: "want", label: "อยากอ่าน" },
    { id: "done", label: "อ่านจบแล้ว" },
  ]);
});

test("feature keeps its contract values", () => {
  assert.equal(feature.id, "reading");
  assert.equal(feature.title, "บันทึกการอ่าน");
  assert.equal(feature.group, "note");
  assert.equal(feature.icon, "./planner/art/reading.webp");
  assert.equal(feature.emoji, "📚");
  assert.deepEqual(empty(), { books: [] });
  assert.equal(typeof feature.mount, "function");
});

test("empty() and normalize() start from an empty log", () => {
  assert.deepEqual(normalize(undefined), { books: [] });
  assert.deepEqual(normalize(null), { books: [] });
  assert.deepEqual(normalize("garbage"), { books: [] });
  assert.deepEqual(normalize({ books: "x" }), { books: [] });
  assert.deepEqual(normalize({}), { books: [] });
  assert.deepEqual(normalize(empty()), { books: [] });
});

test("normalize repairs bad books and fills defaults", () => {
  const raw = {
    books: [
      { title: "ไม่มี id" },
      { id: "ok" },
      "text",
      null,
      { id: "a", title: "  ปกดี  ", pages: "40", page: 90, status: "weird", rating: 9, started: "bad", finished: "2026-02-30", sessions: "x" },
      { id: "a", title: "ซ้ำ" },
      {
        id: "b",
        title: "เก็บ session",
        pages: 10,
        page: 4,
        sessions: [
          { iso: "2026-12-01", pages: 2 },
          { iso: "2026-12-01", pages: 3 },
          { iso: "nope", pages: 5 },
          { iso: "2026-12-02", pages: -1 },
          { iso: "2026-12-03", pages: 1 },
        ],
      },
    ],
  };
  const got = normalize(raw);
  assert.equal(got.books.length, 2);
  assert.deepEqual(got.books[0], {
    id: "a",
    title: "ปกดี",
    author: "",
    pages: 40,
    page: 40,
    status: "want",
    rating: 5,
    started: "",
    finished: "",
    note: "",
    sessions: [],
  });
  assert.equal(got.books[1].id, "b");
  assert.equal(got.books[1].page, 4);
  assert.deepEqual(got.books[1].sessions, [
    { iso: "2026-12-01", pages: 5 },
    { iso: "2026-12-03", pages: 1 },
  ]);
});

test("addBook ignores a blank title and keeps other keys", () => {
  const base = { books: [], other: 1 };
  assert.deepEqual(addBook(base, { title: "   ", pages: 10 }, DAY), base);
  assert.deepEqual(addBook(base, { pages: 10 }, DAY), base);

  const next = addBook(base, { title: "  ใหม่  ", author: " ก ", pages: "-3" }, DAY);
  assert.equal(next.other, 1);
  assert.equal(next.books.length, 1);
  const book = next.books[0];
  assert.ok(book.id);
  assert.equal(book.title, "ใหม่");
  assert.equal(book.author, "ก");
  assert.equal(book.pages, 0);
  assert.equal(book.page, 0);
  assert.equal(book.status, "want");
  assert.equal(book.rating, 0);
  assert.equal(book.started, "");
  assert.equal(book.finished, "");
  assert.deepEqual(book.sessions, []);
});

test("addBook with status reading sets started to today", () => {
  const next = addBook(empty(), { title: "x", status: "reading", pages: 5 }, DAY);
  assert.equal(next.books[0].status, "reading");
  assert.equal(next.books[0].started, DAY);
});

test("editBook changes fields, keeps a blank title as unchanged and clamps the page", () => {
  const data = sample();
  assert.equal(editBook(data, "b1", { title: " " }, DAY), data);
  assert.equal(editBook(data, "zzz", { title: "x" }, DAY), data);

  const next = editBook(data, "b1", { title: "ชื่อใหม่", author: "อีก", pages: 50, note: "โน้ตใหม่" }, DAY);
  const book = next.books.find((b) => b.id === "b1");
  assert.equal(book.title, "ชื่อใหม่");
  assert.equal(book.author, "อีก");
  assert.equal(book.pages, 50);
  assert.equal(book.page, 50);
  assert.equal(book.note, "โน้ตใหม่");
  assert.equal(next.books.find((b) => b.id === "b2").title, "เล่มจบแล้ว");
});

test("editBook status change follows the status rules", () => {
  const data = sample();
  const next = editBook(data, "b1", { title: "x", status: "done" }, DAY);
  assert.equal(next.books[0].status, "done");
  assert.equal(next.books[0].finished, DAY);
});

test("deleteBook removes only the wanted book", () => {
  const data = sample();
  const next = deleteBook(data, "b1");
  assert.deepEqual(next.books.map((b) => b.id), ["b2"]);
  assert.equal(deleteBook(data, "zzz"), data);
});

test("logReading advances, adds a session and sets status", () => {
  const data = sample();
  const next = logReading(data, "b1", 150, DAY);
  const book = next.books.find((b) => b.id === "b1");
  assert.equal(book.page, 150);
  assert.deepEqual(book.sessions, [
    { iso: "2026-12-13", pages: 20 },
    { iso: "2026-12-14", pages: 30 },
  ]);
  assert.equal(book.status, "reading");
});

test("logReading merges two sessions on the same day", () => {
  const once = logReading(sample(), "b1", 130, DAY);
  const twice = logReading(once, "b1", 140, DAY);
  const book = twice.books.find((b) => b.id === "b1");
  assert.equal(book.page, 140);
  assert.deepEqual(book.sessions, [
    { iso: "2026-12-13", pages: 20 },
    { iso: "2026-12-14", pages: 20 },
  ]);
});

test("logReading lowering the page adds no session and keeps status", () => {
  const data = sample();
  const next = logReading(data, "b1", 60, DAY);
  const book = next.books.find((b) => b.id === "b1");
  assert.equal(book.page, 60);
  assert.deepEqual(book.sessions, [{ iso: "2026-12-13", pages: 20 }]);
  assert.equal(book.status, "reading");
  assert.equal(book.started, "2026-12-01");
});

test("logReading reaching the last page marks the book done with finished today", () => {
  const next = logReading(sample(), "b1", 999, DAY);
  const book = next.books.find((b) => b.id === "b1");
  assert.equal(book.page, 300);
  assert.equal(book.status, "done");
  assert.equal(book.finished, DAY);
  assert.equal(logReading(sample(), "zzz", 5, DAY).books[0].page, 120);
});

test("logReading on a book with unknown pages never auto-finishes", () => {
  const data = addBook(empty(), { title: "ไม่รู้หน้า", status: "reading" }, DAY);
  const once = logReading(data, data.books[0].id, 12, DAY);
  const twice = logReading(once, data.books[0].id, 40, DAY);
  assert.equal(twice.books[0].page, 40);
  assert.equal(twice.books[0].status, "reading");
  assert.equal(twice.books[0].finished, "");
});

test("setStatus applies the status rules", () => {
  const data = sample();
  const want = setStatus(data, "b1", "want", DAY);
  assert.equal(want.books[0].status, "want");
  assert.equal(setStatus(data, "b1", "reading", DAY), data); // already reading
  const done = setStatus(data, "b1", "done", DAY);
  assert.equal(done.books[0].finished, DAY);
  const other = setStatus(data, "b2", "reading", "2026-12-09");
  assert.equal(other.books[1].status, "reading");
  assert.equal(other.books[1].finished, "2026-12-02");
  assert.equal(setStatus(data, "b1", "junk", DAY).books[0].status, "want");
});

test("setRating clamps 1..5 and a repeated star clears it", () => {
  const data = sample();
  assert.equal(setRating(data, "b1", 9).books[0].rating, 5);
  assert.equal(setRating(data, "b1", -2).books[0].rating, 0);
  assert.equal(setRating(data, "b1", 3).books[0].rating, 0); // same value toggles off
  assert.equal(setRating(data, "b1", 2).books[0].rating, 2);
  assert.equal(setRating(data, "zzz", 4), data);
});

test("progress gives 0..100 and 0 for unknown pages", () => {
  assert.equal(progress({ pages: 300, page: 120 }), 40);
  assert.equal(progress({ pages: 300, page: 0 }), 0);
  assert.equal(progress({ pages: 300, page: 999 }), 100);
  assert.equal(progress({ pages: 0, page: 12 }), 0);
  assert.equal(progress({}), 0);
  assert.equal(progress(null), 0);
});

test("stats counts only the asked year", () => {
  const data = sample();
  assert.deepEqual(stats(data, 2026), { finished: 1, pagesRead: 50 });
  assert.deepEqual(stats(data, "2026"), { finished: 1, pagesRead: 50 });
  assert.deepEqual(stats(data, 2025), { finished: 0, pagesRead: 0 });
  assert.deepEqual(stats(empty(), 2026), { finished: 0, pagesRead: 0 });
});

test("onDate prints sessions then finished books for that day only", () => {
  const data = sample();
  const own = logReading(data, "b1", 140, "2026-12-02");
  assert.deepEqual(feature.onDate(normalize(own), "2026-12-02"), [
    { text: "อ่าน 한국 소설 20 หน้า", done: true },
    { text: "อ่าน เล่มจบแล้ว 30 หน้า", done: true },
    { text: "อ่านจบ เล่มจบแล้ว", done: true },
  ]);
  assert.deepEqual(feature.onDate(normalize(own), "2026-12-14"), []);
  assert.deepEqual(feature.onDate(normalize(own), "bad"), []);
});

test("no model function mutates a frozen input", () => {
  const data = deepFreeze(sample());
  const before = JSON.stringify(data);
  normalize(data);
  addBook(data, { title: "ใหม่", pages: 3 }, DAY);
  editBook(data, "b1", { title: "แก้", pages: 10, status: "done" }, DAY);
  deleteBook(data, "b2");
  logReading(data, "b1", 150, DAY);
  setStatus(data, "b1", "done", DAY);
  setRating(data, "b1", 5);
  progress(data.books[0]);
  stats(data, 2026);
  feature.onDate(data, "2026-12-13");
  assert.equal(JSON.stringify(data), before);
});

test("model functions return new objects", () => {
  const data = sample();
  assert.notEqual(addBook(data, { title: "x" }, DAY), data);
  assert.notEqual(deleteBook(data, "b1"), data);
  const next = logReading(data, "b1", 150, DAY);
  assert.notEqual(next, data);
  assert.notEqual(next.books[0], data.books[0]);
  assert.deepEqual(next.books[1], data.books[1]); // untouched book stays as it was
});
