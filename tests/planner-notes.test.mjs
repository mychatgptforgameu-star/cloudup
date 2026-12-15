import test from "node:test";
import assert from "node:assert/strict";
import {
  feature,
  NOTE_COLORS,
  NOTE_ICONS,
  normalize,
  addNote,
  editNote,
  deleteNote,
  togglePin,
  search,
  sorted,
  firstLine,
  onDate,
  noteHeading,
  editorStamp,
} from "../planner/features/notes.js";
import { STICKERS } from "../planner/features/diary-const.js";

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
function note(id, text, extra = {}) {
  return { id, text, color: "#ffffff", pinned: false, created: at("2026-12-01"), updated: at("2026-12-01"), ...extra };
}
function data(...notes) {
  return { notes };
}
const FIXTURE = () =>
  deepFreeze(
    data(
      note("a", "ซื้อนม\nนมจืด 2 กล่อง", { pinned: true, created: at("2026-12-14"), updated: at("2026-12-14", 9) }),
      note("b", "Hello world", { color: "#e1f0fa", created: at("2026-12-13"), updated: at("2026-12-13", 8) }),
      note("c", "โน้ตเก่า", { color: "#fde4e7", created: at("2026-12-02"), updated: at("2026-12-02") }),
    ),
  );

test("NOTE_COLORS is the fixed palette", () => {
  assert.deepEqual(NOTE_COLORS, [
    { value: "#ffffff", label: "ขาว" },
    { value: "#fff1c9", label: "เหลือง" },
    { value: "#fde4e7", label: "ชมพู" },
    { value: "#e4f2cf", label: "เขียว" },
    { value: "#e1f0fa", label: "ฟ้า" },
    { value: "#ffe1c7", label: "ส้มพีช" },
    { value: "#ffd6d6", label: "แดงอ่อน" },
    { value: "#f7dcf0", label: "ชมพูม่วง" },
    { value: "#e6dcf7", label: "ลาเวนเดอร์" },
    { value: "#d6e4fb", label: "ฟ้าคราม" },
    { value: "#d3eef2", label: "ฟ้าน้ำทะเล" },
    { value: "#d6f3e6", label: "มินต์" },
    { value: "#f3f7c6", label: "เหลืองมะนาว" },
    { value: "#efe6da", label: "น้ำตาลอ่อน" },
  ]);
});

test("NOTE_ICONS lists the felt sticker names in order", () => {
  assert.equal(NOTE_ICONS.length, 16);
  assert.deepEqual(
    NOTE_ICONS,
    STICKERS.map((s) => s.name),
  );
  assert.deepEqual(NOTE_ICONS.slice(0, 3), ["miso", "sarang", "pets"]);
  assert.equal(NOTE_ICONS[15], "rainbow");
});

test("empty gives a fresh notes container", () => {
  assert.deepEqual(feature.empty(), { notes: [] });
  assert.deepEqual(feature.empty(), { notes: [] });
});

test("normalize drops bad items and fills defaults", () => {
  const raw = deepFreeze({
    notes: [
      note("ok", "เก็บไว้", { color: "#e4f2cf", pinned: true, created: at("2026-12-05"), updated: at("2026-12-06") }),
      { text: "ไม่มี id" },
      { id: "", text: "id ว่าง" },
      { id: "num", text: 5 },
      "ขยะ",
      null,
      { id: "fix", text: "เดิมค่า", color: "red", pinned: "yes", created: "x", updated: null },
    ],
  });
  const out = normalize(raw);
  assert.equal(out.notes.length, 2);
  assert.deepEqual(out.notes[0], {
    id: "ok",
    text: "เก็บไว้",
    title: "",
    color: "#e4f2cf",
    icon: "",
    pinned: true,
    created: at("2026-12-05"),
    updated: at("2026-12-06"),
  });
  assert.equal(out.notes[1].id, "fix");
  assert.equal(out.notes[1].color, "#fff1c9");
  assert.equal(out.notes[1].pinned, false);
  assert.equal(typeof out.notes[1].created, "number");
  assert.equal(typeof out.notes[1].updated, "number");
});

test("normalize survives garbage and keeps long multiline text", () => {
  assert.deepEqual(normalize(undefined), { notes: [] });
  assert.deepEqual(normalize("garbage"), { notes: [] });
  assert.deepEqual(normalize({ notes: "x" }), { notes: [] });
  assert.deepEqual(normalize({ notes: [{ id: "1", text: "" }] }).notes.length, 1);
  const long = "ก".repeat(500) + "\n" + "ข".repeat(200);
  const out = normalize({ notes: [note("l", long)] });
  assert.equal(out.notes[0].text, long);
});

test("addNote creates a note, trims text and defaults the color", () => {
  const base = data();
  const now = at("2026-12-14", 11, 30);
  const out = addNote(base, { text: "  งานด่วน\nโทรหาช่าง  " }, now);
  assert.equal(out.notes.length, 1);
  const n = out.notes[0];
  assert.equal(n.text, "งานด่วน\nโทรหาช่าง");
  assert.equal(n.color, "#fff1c9");
  assert.equal(n.pinned, false);
  assert.equal(n.created, now);
  assert.equal(n.updated, now);
  assert.equal(typeof n.id, "string");
  assert.ok(n.id.length > 3);
  assert.notEqual(addNote(base, { text: "x" }, now).notes[0].id, n.id);
  const custom = addNote(base, { text: "สี", color: "#fde4e7" }, now);
  assert.equal(custom.notes[0].color, "#fde4e7");
  assert.equal(addNote(base, { text: "bad", color: "red" }, now).notes[0].color, "#fff1c9");
});

test("addNote keeps data on blank text", () => {
  const base = FIXTURE();
  for (const blank of ["", "   ", "\n\n", undefined]) {
    const out = addNote(base, { text: blank }, at("2026-12-14"));
    assert.deepEqual(out, normalize(base));
  }
});

test("editNote changes text and color, sets updated, keeps created", () => {
  const now = at("2026-12-15", 7, 5);
  const out = editNote(FIXTURE(), "c", { text: "แก้แล้ว", color: "#e1f0fa" }, now);
  const n = out.notes.find((x) => x.id === "c");
  assert.equal(n.text, "แก้แล้ว");
  assert.equal(n.color, "#e1f0fa");
  assert.equal(n.updated, now);
  assert.equal(n.created, at("2026-12-02"));
  const keep = editNote(FIXTURE(), "c", { text: "  " }, now);
  assert.equal(keep.notes.find((x) => x.id === "c").text, "โน้ตเก่า");
  const miss = editNote(FIXTURE(), "zzz", { text: "ไม่มี" }, now);
  assert.deepEqual(miss, normalize(FIXTURE()));
});

test("deleteNote removes one id only", () => {
  const out = deleteNote(FIXTURE(), "b");
  assert.deepEqual(
    out.notes.map((n) => n.id),
    ["a", "c"],
  );
  assert.equal(deleteNote(FIXTURE(), "zzz").notes.length, 3);
});

test("togglePin flips and flips back", () => {
  const once = togglePin(FIXTURE(), "c");
  assert.equal(once.notes.find((n) => n.id === "c").pinned, true);
  const twice = togglePin(once, "c");
  assert.equal(twice.notes.find((n) => n.id === "c").pinned, false);
  assert.deepEqual(togglePin(FIXTURE(), "zzz"), normalize(FIXTURE()));
});

test("search matches Thai and English case-insensitively, blank gives all", () => {
  assert.deepEqual(
    search(FIXTURE(), "HELLO").map((n) => n.id),
    ["b"],
  );
  assert.deepEqual(
    search(FIXTURE(), "เก่า").map((n) => n.id),
    ["c"],
  );
  assert.deepEqual(
    search(FIXTURE(), "นม").map((n) => n.id),
    ["a"],
  );
  assert.equal(search(FIXTURE(), "").length, 3);
  assert.equal(search(FIXTURE(), "   ").length, 3);
  assert.deepEqual(search(FIXTURE(), "ไม่มีคำนี้"), []);
});

test("sorted puts pinned first then newest update", () => {
  const out = sorted([
    note("old", "a", { updated: at("2026-12-01") }),
    note("new", "b", { updated: at("2026-12-20") }),
    note("pin", "c", { pinned: true, updated: at("2026-11-01") }),
  ]);
  assert.deepEqual(
    out.map((n) => n.id),
    ["pin", "new", "old"],
  );
  assert.deepEqual(sorted("garbage"), []);
});

test("firstLine takes the first trimmed line, max 60 chars plus ellipsis", () => {
  assert.equal(firstLine("one\ntwo\nthree"), "one");
  assert.equal(firstLine("  spaced  "), "spaced");
  assert.equal(firstLine(""), "");
  assert.equal(firstLine(undefined), "");
  const exact = "ก".repeat(60);
  assert.equal(firstLine(exact), exact);
  assert.equal(firstLine(exact + "ก"), "ก".repeat(60) + "…");
});

test("onDate lists notes created that local day", () => {
  const out = onDate(FIXTURE(), "2026-12-14");
  assert.deepEqual(out, [{ text: "โน้ต: ซื้อนม", done: false }]);
  assert.deepEqual(onDate(FIXTURE(), "2026-12-13"), [{ text: "โน้ต: Hello world", done: false }]);
  assert.deepEqual(onDate(FIXTURE(), "2026-12-31"), []);
  const created = at("2026-12-14", 23, 59);
  assert.deepEqual(onDate({ notes: [note("late", "ดึก", { created })] }, "2026-12-14"), [
    { text: "โน้ต: ดึก", done: false },
  ]);
});

test("every model function runs on a deep-frozen input without mutation", () => {
  const base = FIXTURE();
  const before = JSON.stringify(base);
  assert.equal(addNote(base, { text: "ใหม่" }, 1).notes.length, 4);
  assert.equal(editNote(base, "a", { text: "ปลี่ยน" }, 1).notes.length, 3);
  assert.equal(deleteNote(base, "a").notes.length, 2);
  assert.ok(Array.isArray(togglePin(base, "a").notes));
  assert.ok(Array.isArray(search(base, "โน้ต")));
  assert.ok(Array.isArray(sorted(base.notes)));
  assert.ok(Array.isArray(onDate(base, "2026-12-14")));
  assert.equal(firstLine(base.notes[0].text), "ซื้อนม");
  assert.deepEqual(normalize(base), normalize(base));
  assert.equal(JSON.stringify(base), before);
});

test("feature contract and quick add", async () => {
  assert.equal(feature.id, "notes");
  assert.equal(feature.title, "โน้ตด่วน");
  assert.equal(feature.group, "tab");
  assert.equal(feature.icon, "./planner/art/notes.webp");
  assert.equal(feature.emoji, "📝");
  assert.equal(typeof feature.mount, "function");
  assert.equal(feature.quick.length, 1);
  assert.equal(feature.quick[0].label, "โน้ตด่วน");

  const section = data();
  const toasts = [];
  const ctx = {
    store: {
      get: () => section,
      set: (_s, v) => {
        section.notes = v.notes;
      },
    },
    sheet: async () => ({ text: "จาก quick" }),
    toast: (t) => toasts.push(t),
  };
  await feature.quick[0].run(ctx);
  assert.equal(section.notes.length, 1);
  assert.equal(section.notes[0].text, "จาก quick");
  assert.deepEqual(toasts, ["จดแล้ว"]);

  const cancelled = { ...ctx, sheet: async () => null };
  await feature.quick[0].run(cancelled);
  assert.equal(section.notes.length, 1);
  assert.deepEqual(toasts, ["จดแล้ว"]);
});

test("normalize keeps title as given, cuts it to 120 and defaults non-strings to empty", () => {
  const long = "ก".repeat(150);
  const out = normalize({
    notes: [
      note("t", "body", { title: "  หัวข้อเดิม  " }),
      note("cut", "body", { title: long }),
      note("num", "body", { title: 42 }),
      note("none", "body"),
      note("only", "", { title: "หัวข้อเดี่ยว" }),
    ],
  });
  assert.equal(out.notes[0].title, "  หัวข้อเดิม  ");
  assert.equal(out.notes[1].title, "ก".repeat(120));
  assert.equal(out.notes[2].title, "");
  assert.equal(out.notes[3].title, "");
  assert.equal(out.notes[4].text, "");
  assert.equal(out.notes[4].title, "หัวข้อเดี่ยว");
  for (const n of normalize(FIXTURE()).notes) assert.equal(n.title, "");
  assert.ok("title" in normalize({ notes: [note("x", "y")] }).notes[0]);
});

test("addNote saves a title-only note, trims and cuts the title, drops both-blank", () => {
  const now = at("2026-12-14", 11, 30);
  const titled = addNote(data(), { title: "  หัวข้อ  ", text: "  เนื้อหา  " }, now);
  assert.equal(titled.notes.length, 1);
  assert.equal(titled.notes[0].title, "หัวข้อ");
  assert.equal(titled.notes[0].text, "เนื้อหา");
  const only = addNote(data(), { title: "  เฉพาะหัวข้อ  " }, now);
  assert.equal(only.notes.length, 1);
  assert.equal(only.notes[0].title, "เฉพาะหัวข้อ");
  assert.equal(only.notes[0].text, "");
  assert.equal(only.notes[0].color, "#fff1c9");
  const long = addNote(data(), { title: "ก".repeat(130) }, now);
  assert.equal(long.notes[0].title, "ก".repeat(120));
  const blank = FIXTURE();
  assert.deepEqual(addNote(blank, { title: "   ", text: "\n" }, now), normalize(blank));
  assert.deepEqual(addNote(blank, {}, now), normalize(blank));
});

test("editNote sets title, allows an empty body with a title, keeps old text when both blank", () => {
  const now = at("2026-12-15", 7, 5);
  const titled = editNote(FIXTURE(), "c", { title: "  หัวเรื่อง  " }, now);
  const c1 = titled.notes.find((x) => x.id === "c");
  assert.equal(c1.title, "หัวเรื่อง");
  assert.equal(c1.text, "โน้ตเก่า");
  assert.equal(c1.updated, now);
  const emptyBody = editNote(titled, "c", { text: "   " }, now);
  const c2 = emptyBody.notes.find((x) => x.id === "c");
  assert.equal(c2.title, "หัวเรื่อง");
  assert.equal(c2.text, "");
  const cleared = editNote(emptyBody, "c", { title: "", text: "  " }, now);
  const c3 = cleared.notes.find((x) => x.id === "c");
  assert.equal(c3.title, "");
  assert.equal(c3.text, "");
  const keep = editNote(FIXTURE(), "c", { title: "", text: "  " }, now);
  assert.equal(keep.notes.find((x) => x.id === "c").text, "โน้ตเก่า");
  assert.equal(keep.notes.find((x) => x.id === "c").title, "");
  const cutTitle = editNote(FIXTURE(), "b", { title: "ข".repeat(140) }, now);
  assert.equal(cutTitle.notes.find((x) => x.id === "b").title, "ข".repeat(120));
});

test("search matches the title too", () => {
  const base = data(note("a", "เนื้อหา", { title: "ซื้อของ" }), note("b", "หัวข้อในเนื้อหา"));
  assert.deepEqual(
    search(base, "ซื้อ").map((n) => n.id),
    ["a"],
  );
  assert.deepEqual(
    search(base, "หัวข้อ").map((n) => n.id),
    ["b"],
  );
  assert.equal(search(base, "").length, 2);
});

test("noteHeading prefers the title, cut at 60, else the first line", () => {
  assert.equal(noteHeading(note("a", "บรรทัดแรก\nบรรทัดสอง", { title: "  หัวข้อ  " })), "หัวข้อ");
  assert.equal(noteHeading(note("a", "บรรทัดแรก", { title: "   " })), "บรรทัดแรก");
  assert.equal(noteHeading(note("a", "บรรทัดแรก")), "บรรทัดแรก");
  const exact = "ก".repeat(60);
  assert.equal(noteHeading(note("a", "x", { title: exact })), exact);
  assert.equal(noteHeading(note("a", "x", { title: exact + "ก" })), exact + "…");
});

test("onDate uses the title when set, else the first line", () => {
  const base = data(
    note("a", "เนื้อหาเต็ม\nบรรทัดสอง", { title: "หัวข้อ", created: at("2026-12-14", 9) }),
    note("b", "ไม่มีหัวข้อ\nบรรทัดสอง", { created: at("2026-12-14", 10) }),
    note("c", "ห้ามขึ้น", { title: "   ", created: at("2026-12-14", 11) }),
  );
  assert.deepEqual(onDate(base, "2026-12-14"), [
    { text: "โน้ต: หัวข้อ", done: false },
    { text: "โน้ต: ไม่มีหัวข้อ", done: false },
    { text: "โน้ต: ห้ามขึ้น", done: false },
  ]);
});

test("editorStamp formats day, short Thai month, full Buddhist year and 24h time", () => {
  assert.equal(editorStamp(new Date(2026, 11, 16, 0, 14).getTime()), "16 ธ.ค. 2569 00:14 น.");
  assert.equal(editorStamp(new Date(2026, 0, 5, 9, 7).getTime()), "5 ม.ค. 2569 09:07 น.");
  assert.equal(editorStamp(new Date(2026, 6, 31, 23, 59).getTime()), "31 ก.ค. 2569 23:59 น.");
});

test("new model helpers run on deep-frozen input without mutation", () => {
  const base = deepFreeze(data(note("t", "body", { title: "หัว" })));
  const before = JSON.stringify(base);
  assert.equal(noteHeading(base.notes[0]), "หัว");
  assert.deepEqual(
    search(base, "หัว").map((n) => n.id),
    ["t"],
  );
  assert.equal(addNote(base, { title: "ใหม่" }, 1).notes.length, 2);
  assert.equal(editNote(base, "t", { title: "เปลี่ยน", text: "" }, 1).notes[0].title, "เปลี่ยน");
  assert.equal(JSON.stringify(base), before);
});

test("all 14 colors are accepted by normalize, addNote and editNote", () => {
  assert.equal(NOTE_COLORS.length, 14);
  const now = at("2026-12-15", 9);
  for (const c of NOTE_COLORS) {
    const frozen = deepFreeze(data(note("a", "body", { color: c.value })));
    assert.equal(normalize(frozen).notes[0].color, c.value);
    assert.equal(addNote(deepFreeze(data()), { text: "x", color: c.value }, now).notes[0].color, c.value);
    const edited = editNote(frozen, "a", { color: c.value }, now);
    assert.equal(edited.notes[0].color, c.value);
  }
});

test("normalize keeps a valid icon and turns an invalid or missing one into empty", () => {
  const raw = deepFreeze({
    notes: [
      note("good", "a", { icon: "heart" }),
      note("last", "b", { icon: "rainbow" }),
      note("empty", "c", { icon: "" }),
      note("missing", "d"),
      note("bad", "e", { icon: "nope" }),
      note("num", "f", { icon: 5 }),
      note("nil", "g", { icon: null }),
      note("obj", "h", { icon: { name: "heart" } }),
      note("proto", "i", { icon: "constructor" }),
      note("space", "j", { icon: " heart " }),
    ],
  });
  const out = normalize(raw);
  assert.deepEqual(
    out.notes.map((n) => n.icon),
    ["heart", "rainbow", "", "", "", "", "", "", "", ""],
  );
  for (const name of NOTE_ICONS) {
    assert.equal(normalize({ notes: [note("x", "y", { icon: name })] }).notes[0].icon, name);
  }
});

test("addNote stores a valid icon and defaults a bad or missing one to empty", () => {
  const now = at("2026-12-15", 9);
  const ok = addNote(deepFreeze(data()), { text: "มีไอคอน", icon: "cat" }, now);
  assert.equal(ok.notes[0].icon, "cat");
  for (const name of NOTE_ICONS) {
    assert.equal(addNote(deepFreeze(data()), { text: "x", icon: name }, now).notes[0].icon, name);
  }
  assert.equal(addNote(deepFreeze(data()), { text: "x" }, now).notes[0].icon, "");
  assert.equal(addNote(deepFreeze(data()), { text: "x", icon: "" }, now).notes[0].icon, "");
  assert.equal(addNote(deepFreeze(data()), { text: "x", icon: "nope" }, now).notes[0].icon, "");
  assert.equal(addNote(deepFreeze(data()), { text: "x", icon: 7 }, now).notes[0].icon, "");
  assert.equal(addNote(deepFreeze(data()), { title: "หัว", icon: "star" }, now).notes[0].icon, "star");
});

test("addNote drops a note that has only an icon", () => {
  const base = FIXTURE();
  const now = at("2026-12-15", 9);
  for (const input of [{ icon: "heart" }, { title: "   ", text: "\n", icon: "heart" }, { title: "", text: "  ", icon: "cat" }]) {
    assert.deepEqual(addNote(base, input, now), normalize(base));
  }
  assert.deepEqual(addNote(deepFreeze(data()), { icon: "heart" }, now), { notes: [] });
});

test("editNote sets an icon, clears it with an empty string and ignores a bad one", () => {
  const now = at("2026-12-15", 9);
  const set = editNote(FIXTURE(), "c", { icon: "sun" }, now);
  const c1 = set.notes.find((x) => x.id === "c");
  assert.equal(c1.icon, "sun");
  assert.equal(c1.updated, now);
  assert.equal(c1.text, "โน้ตเก่า");
  assert.equal(c1.color, "#fde4e7");
  const cleared = editNote(set, "c", { icon: "" }, now);
  assert.equal(cleared.notes.find((x) => x.id === "c").icon, "");
  const bad = editNote(set, "c", { icon: "nope" }, now);
  assert.equal(bad.notes.find((x) => x.id === "c").icon, "sun");
  const badType = editNote(set, "c", { icon: 5 }, now);
  assert.equal(badType.notes.find((x) => x.id === "c").icon, "sun");
  const badNull = editNote(set, "c", { icon: null }, now);
  assert.equal(badNull.notes.find((x) => x.id === "c").icon, "sun");
  const untouched = editNote(FIXTURE(), "a", { icon: "cat" }, now);
  assert.equal(untouched.notes.find((x) => x.id === "a").icon, "cat");
  assert.equal(untouched.notes.find((x) => x.id === "c").icon, "");
  for (const name of NOTE_ICONS) {
    const out = editNote(FIXTURE(), "b", { icon: name }, now);
    assert.equal(out.notes.find((x) => x.id === "b").icon, name);
  }
  assert.deepEqual(editNote(FIXTURE(), "zzz", { icon: "heart" }, now), normalize(FIXTURE()));
});

test("icon helpers run on deep-frozen input without mutation", () => {
  const base = deepFreeze(
    data(note("a", "body", { icon: "flower", color: "#ffe1c7" }), note("b", "ไม่มีไอคอน")),
  );
  const before = JSON.stringify(base);
  const norm = normalize(base);
  assert.equal(norm.notes[0].icon, "flower");
  assert.equal(norm.notes[1].icon, "");
  const added = addNote(base, { text: "ใหม่", icon: "music", color: "#d6f3e6" }, 1);
  assert.equal(added.notes[2].icon, "music");
  assert.equal(added.notes[2].color, "#d6f3e6");
  const set = editNote(base, "b", { icon: "gift" }, 1);
  assert.equal(set.notes[1].icon, "gift");
  const cleared = editNote(base, "a", { icon: "" }, 1);
  assert.equal(cleared.notes[0].icon, "");
  const bad = editNote(base, "a", { icon: "bad" }, 1);
  assert.equal(bad.notes[0].icon, "flower");
  assert.deepEqual(addNote(base, { icon: "gift" }, 1), norm);
  assert.equal(JSON.stringify(base), before);
});
