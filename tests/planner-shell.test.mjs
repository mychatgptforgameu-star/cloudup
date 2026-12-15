import test from "node:test";
import assert from "node:assert/strict";
import { parseRoute, planGroups, quickActions, backupFileName, convertValues } from "../planner/shell.js";
import { FEATURES } from "../planner/registry.js";

const feats = [
  { id: "matrix", title: "ตารางความสำคัญ", group: "plan", emoji: "🎯", quick: [{ label: "เพิ่มงาน" }, { label: "งานวันนี้" }] },
  { id: "reading", title: "บันทึกการอ่าน", group: "note", emoji: "📚" },
  { id: "notes", title: "โน้ตด่วน", group: "tab", emoji: "📝", quick: [{ label: "โน้ตใหม่" }] },
];

test("parseRoute: empty and default forms go to plan", () => {
  for (const hash of ["", "#", "#/plan", "#/nope", "#/f/", undefined, null]) {
    assert.deepEqual(parseRoute(hash), { name: "plan" });
  }
});

test("parseRoute: every plain route", () => {
  assert.deepEqual(parseRoute("#/calendar"), { name: "calendar" });
  assert.deepEqual(parseRoute("#/notes"), { name: "notes" });
  assert.deepEqual(parseRoute("#/menu"), { name: "menu" });
  assert.deepEqual(parseRoute("#/upload"), { name: "upload" });
  assert.deepEqual(parseRoute("#files"), { name: "files" });
});

test("parseRoute: feature ids of group plan and note", () => {
  assert.deepEqual(parseRoute("#/f/matrix"), { name: "feature", id: "matrix" });
  assert.deepEqual(parseRoute("#/f/reading"), { name: "feature", id: "reading" });
  for (const feature of FEATURES.filter((f) => f.group === "plan" || f.group === "note")) {
    assert.deepEqual(parseRoute(`#/f/${feature.id}`), { name: "feature", id: feature.id });
  }
});

test("parseRoute: tab-group ids are not feature routes", () => {
  assert.deepEqual(parseRoute("#/f/notes"), { name: "plan" });
  assert.deepEqual(parseRoute("#/f/events"), { name: "plan" });
});

test("parseRoute: unknown feature id goes to plan", () => {
  assert.deepEqual(parseRoute("#/f/unknown"), { name: "plan" });
  assert.deepEqual(parseRoute("#/f/Matrix"), { name: "plan" });
  assert.deepEqual(parseRoute("#/f/matrix/x"), { name: "plan" });
});

test("parseRoute: explicit features list overrides the registry", () => {
  assert.deepEqual(parseRoute("#/f/matrix", feats), { name: "feature", id: "matrix" });
  assert.deepEqual(parseRoute("#/f/bills", feats), { name: "plan" });
});

test("parseRoute: account page", () => {
  assert.deepEqual(parseRoute("#/account"), { name: "account" });
});

test("planGroups: order, titles and cards", () => {
  const groups = planGroups(feats);
  assert.deepEqual(groups.map((g) => g.key), ["upload", "plan", "note"]);
  assert.deepEqual(groups.map((g) => g.title), ["อัพขึ้นอากาศ", "วางแผน", "บันทึก"]);
  assert.deepEqual(groups[0].cards, [
    { kind: "upload", id: "media", title: "อัปรูป/วิดีโอ", emoji: "📷", art: "up-media" },
    { kind: "upload", id: "files", title: "ไฟล์อื่น", emoji: "📁", art: "up-files" },
    { kind: "upload", id: "browse", title: "ดูไฟล์", emoji: "☁️", art: "up-browse" },
  ]);
  assert.deepEqual(groups[1].cards, [{ kind: "feature", id: "matrix", title: "ตารางความสำคัญ", emoji: "🎯", art: "matrix" }]);
  assert.deepEqual(groups[2].cards, [{ kind: "feature", id: "reading", title: "บันทึกการอ่าน", emoji: "📚", art: "reading" }]);
});

test("planGroups: empty groups are dropped", () => {
  const groups = planGroups(feats.filter((f) => f.group === "plan"));
  assert.deepEqual(groups.map((g) => g.key), ["upload", "plan"]);
  assert.deepEqual(planGroups([]).map((g) => g.key), ["upload"]);
});

test("planGroups: default registry has plan and note cards", () => {
  const groups = planGroups();
  assert.deepEqual(groups.map((g) => g.key), ["upload", "plan", "note"]);
  assert.ok(groups[1].cards.length >= 1);
  assert.ok(groups[2].cards.length >= 1);
  assert.ok(groups[1].cards.every((c) => c.kind === "feature" && !c.title.startsWith("undefined")));
});

test("planGroups: cards are copies, mutating them keeps UPLOAD_CARDS intact", () => {
  const first = planGroups(feats);
  first[0].cards[0].title = "x";
  assert.equal(planGroups(feats)[0].cards[0].title, "อัปรูป/วิดีโอ");
});

test("quickActions: upload first, then feature quick entries in order", () => {
  const actions = quickActions(feats);
  assert.deepEqual(actions, [
    { label: "อัปรูป/วิดีโอขึ้นอากาศ", kind: "upload" },
    { label: "เพิ่มงาน", kind: "feature", featureId: "matrix", index: 0 },
    { label: "งานวันนี้", kind: "feature", featureId: "matrix", index: 1 },
    { label: "โน้ตใหม่", kind: "feature", featureId: "notes", index: 0 },
  ]);
});

test("quickActions: features without quick add nothing", () => {
  assert.deepEqual(quickActions([{ id: "a", quick: undefined }, { id: "b" }]), [{ label: "อัปรูป/วิดีโอขึ้นอากาศ", kind: "upload" }]);
  assert.deepEqual(quickActions([]), [{ label: "อัปรูป/วิดีโอขึ้นอากาศ", kind: "upload" }]);
});

test("backupFileName", () => {
  assert.equal(backupFileName("2026-12-14"), "cloudup-planner-2026-12-14.json");
  assert.equal(backupFileName("2027-01-01"), "cloudup-planner-2027-01-01.json");
});

test("convertValues: text trims, required blank is missing", () => {
  const fields = [{ name: "title", type: "text", required: true }, { name: "note", type: "textarea" }];
  assert.deepEqual(convertValues(fields, { title: "  hi  ", note: " x " }), { ok: true, values: { title: "hi", note: "x" }, missing: [] });
  assert.deepEqual(convertValues(fields, { title: "   " }), { ok: false, values: { title: "", note: "" }, missing: ["title"] });
});

test("convertValues: select and color come back trimmed strings", () => {
  const fields = [{ name: "level", type: "select", value: "a" }, { name: "color", type: "color" }];
  assert.deepEqual(convertValues(fields, { level: " b ", color: "#fff" }), { ok: true, values: { level: "b", color: "#fff" }, missing: [] });
});

test("convertValues: number blank -> null, NaN missing only when required", () => {
  const optional = [{ name: "n", type: "number" }];
  assert.deepEqual(convertValues(optional, { n: "  " }), { ok: true, values: { n: null }, missing: [] });
  assert.deepEqual(convertValues(optional, { n: "abc" }), { ok: true, values: { n: null }, missing: [] });
  const required = [{ name: "n", type: "number", required: true }];
  assert.deepEqual(convertValues(required, { n: "abc" }), { ok: false, values: { n: null }, missing: ["n"] });
  assert.deepEqual(convertValues(required, { n: "7" }), { ok: true, values: { n: 7 }, missing: [] });
});

test("convertValues: number clamps to min and max", () => {
  const fields = [{ name: "n", type: "number", min: 2, max: 5 }];
  assert.equal(convertValues(fields, { n: "1" }).values.n, 2);
  assert.equal(convertValues(fields, { n: "9" }).values.n, 5);
  assert.equal(convertValues(fields, { n: "3" }).values.n, 3);
  assert.equal(convertValues([{ name: "n", type: "number", min: 2 }], { n: "0" }).values.n, 2);
  assert.equal(convertValues([{ name: "n", type: "number", max: 5 }], { n: "50" }).values.n, 5);
});

test("convertValues: money uses parseMoney, NaN missing only when required", () => {
  assert.deepEqual(convertValues([{ name: "m", type: "money" }], { m: "1,200.5" }), { ok: true, values: { m: 1200.5 }, missing: [] });
  assert.deepEqual(convertValues([{ name: "m", type: "money" }], { m: "฿ 300" }), { ok: true, values: { m: 300 }, missing: [] });
  assert.deepEqual(convertValues([{ name: "m", type: "money" }], { m: "abc" }), { ok: true, values: { m: null }, missing: [] });
  assert.deepEqual(convertValues([{ name: "m", type: "money", required: true }], { m: "" }), { ok: false, values: { m: null }, missing: ["m"] });
});

test("convertValues: days are sorted unique integers 0..6", () => {
  const fields = [{ name: "d", type: "days" }];
  assert.deepEqual(convertValues(fields, { d: ["3", 1, 3, 8, -1, 6] }), { ok: true, values: { d: [1, 3, 6] }, missing: [] });
  assert.deepEqual(convertValues(fields, { d: [2] }).values.d, [2]);
  assert.deepEqual(convertValues(fields, { d: [] }).values.d, []);
});

test("convertValues: required days empty is missing", () => {
  const fields = [{ name: "d", type: "days", required: true }];
  assert.deepEqual(convertValues(fields, { d: [] }), { ok: false, values: { d: [] }, missing: ["d"] });
  assert.deepEqual(convertValues(fields, {}), { ok: false, values: { d: [] }, missing: ["d"] });
  assert.equal(convertValues(fields, { d: [0] }).ok, true);
});

test("convertValues: single values for days and arrays for text", () => {
  assert.deepEqual(convertValues([{ name: "d", type: "days" }], { d: "4" }).values.d, [4]);
  assert.deepEqual(convertValues([{ name: "t", type: "text" }], { t: ["a", "b"] }).values.t, "a");
});

test("convertValues: ok reflects missing and raw may be empty", () => {
  assert.deepEqual(convertValues([], {}), { ok: true, values: {}, missing: [] });
  assert.equal(convertValues([{ name: "a", type: "text", required: true }], {}).ok, false);
  assert.equal(convertValues([{ name: "a", type: "text", required: true }], null).ok, false);
});
