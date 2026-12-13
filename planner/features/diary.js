// planner/features/diary.js — diary model (pure, node-safe) + the diary feature object.
// Entries live in store section "diary" as { entries: [Entry] }. Every model function returns new data.
import { isIso, isoOf, uid } from "../util.js";
import {
  MOODS,
  BGS,
  INK,
  SIZES,
  ALIGNS,
  DEFAULT_MOOD,
  DEFAULT_BG,
  DEFAULT_STYLE,
  STICKERS,
  LIST_PREFIX,
} from "./diary-const.js";
import { mountList, requestNew } from "./diary-list.js";

const KINDS = ["image", "drawing", "audio", "sticker"];
const MAX_TITLE = 120;
const MAX_TAG = 20;
const MAX_TAGS = 10;
const MAX_PREVIEW = 60;

const moodOk = (v) => MOODS.some((m) => m.value === v);
const bgOk = (v) => BGS.some((b) => b.value === v);
const sizeOk = (v) => SIZES.some((s) => s.value === v);
const inkOk = (v) => INK.some((i) => i.value === v);
const alignOk = (v) => ALIGNS.some((a) => a.value === v);
const stickerOk = (v) => STICKERS.some((s) => s.name === v);

export function empty() {
  return { entries: [] };
}

// One media item repaired, or null. Sticker refs must be a known sticker name.
function repairMedia(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.id !== "string" || item.id === "") return null;
  if (!KINDS.includes(item.kind)) return null;
  if (typeof item.ref !== "string" || item.ref === "") return null;
  if (item.kind === "sticker" && !stickerOk(item.ref)) return null;
  const out = { id: item.id, kind: item.kind, ref: item.ref };
  if (item.kind === "audio" && Number.isFinite(item.dur) && item.dur >= 0) out.dur = item.dur;
  return out;
}

function repairTags(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().slice(0, MAX_TAG);
    if (tag === "" || out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function repairStyle(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    size: sizeOk(s.size) ? s.size : DEFAULT_STYLE.size,
    color: inkOk(s.color) ? s.color : DEFAULT_STYLE.color,
    bold: typeof s.bold === "boolean" ? s.bold : DEFAULT_STYLE.bold,
    align: alignOk(s.align) ? s.align : DEFAULT_STYLE.align,
  };
}

// One entry repaired, or null when it has no string id / no valid iso.
function repairEntry(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.id !== "string") return null;
  if (!isIso(item.iso)) return null;
  const media = Array.isArray(item.media) ? item.media.map(repairMedia).filter(Boolean) : [];
  return {
    id: item.id,
    iso: item.iso,
    title: typeof item.title === "string" ? item.title.trim().slice(0, MAX_TITLE) : "",
    body: typeof item.body === "string" ? item.body : "",
    mood: moodOk(item.mood) ? item.mood : DEFAULT_MOOD,
    bg: bgOk(item.bg) ? item.bg : DEFAULT_BG,
    style: repairStyle(item.style),
    tags: repairTags(item.tags),
    media,
    created: Number.isFinite(item.created) ? item.created : 0,
    updated: Number.isFinite(item.updated) ? item.updated : 0,
  };
}

// Never throws. Garbage -> empty(); keeps only repairable entries; duplicate ids keep the first.
export function normalize(raw) {
  const out = empty();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.entries)) return out;
  const seen = new Set();
  for (const item of raw.entries) {
    const entry = repairEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.entries.push(entry);
  }
  return out;
}

export function newEntry(iso, now) {
  return {
    id: "d_" + uid(),
    iso,
    title: "",
    body: "",
    mood: DEFAULT_MOOD,
    bg: DEFAULT_BG,
    style: { ...DEFAULT_STYLE },
    tags: [],
    media: [],
    created: now,
    updated: now,
  };
}

// Insert or replace by id (created kept). Blank title, blank body and no media -> data unchanged.
export function saveEntry(data, entry, now) {
  const base = normalize(data);
  if (!entry || typeof entry !== "object") return base;
  const title = typeof entry.title === "string" ? entry.title.trim().slice(0, MAX_TITLE) : "";
  const body = typeof entry.body === "string" ? entry.body : "";
  const media = Array.isArray(entry.media) ? entry.media.map(repairMedia).filter(Boolean) : [];
  if (title === "" && body.trim() === "" && media.length === 0) return base;
  const idx = base.entries.findIndex((e) => e.id === entry.id);
  const old = idx >= 0 ? base.entries[idx] : null;
  const saved = {
    id: typeof entry.id === "string" ? entry.id : "d_" + uid(),
    iso: isIso(entry.iso) ? entry.iso : old ? old.iso : isoOf(new Date(now)),
    title,
    body,
    mood: moodOk(entry.mood) ? entry.mood : DEFAULT_MOOD,
    bg: bgOk(entry.bg) ? entry.bg : DEFAULT_BG,
    style: repairStyle(entry.style),
    tags: repairTags(entry.tags),
    media,
    created: old ? old.created : Number.isFinite(entry.created) ? entry.created : now,
    updated: now,
  };
  if (idx >= 0) base.entries[idx] = saved;
  else base.entries.push(saved);
  return base;
}

export function deleteEntry(data, id) {
  const base = normalize(data);
  base.entries = base.entries.filter((e) => e.id !== id);
  return base;
}

// iso desc, then updated desc. New array.
export function sortedEntries(data) {
  return normalize(data).entries.sort((a, b) => b.iso.localeCompare(a.iso) || b.updated - a.updated);
}

// Case-insensitive title/body/tag search; blank query -> all.
export function search(entries, q) {
  const list = Array.isArray(entries) ? entries : [];
  const needle = String(q ?? "").trim().toLowerCase();
  if (needle === "") return [...list];
  return list.filter(
    (e) =>
      String(e.title ?? "").toLowerCase().includes(needle) ||
      String(e.body ?? "").toLowerCase().includes(needle) ||
      (Array.isArray(e.tags) && e.tags.some((t) => String(t).toLowerCase().includes(needle))),
  );
}

// Exact tag match; blank tag -> all.
export function byTag(entries, tag) {
  const list = Array.isArray(entries) ? entries : [];
  const wanted = String(tag ?? "").trim();
  if (wanted === "") return [...list];
  return list.filter((e) => Array.isArray(e.tags) && e.tags.includes(wanted));
}

// Unique tags over all entries, Thai locale order.
export function allTags(data) {
  const seen = new Set();
  for (const e of normalize(data).entries) for (const t of e.tags) seen.add(t);
  return [...seen].sort((a, b) => a.localeCompare(b, "th"));
}

const PREFIXES = [LIST_PREFIX.bullet, LIST_PREFIX.check, LIST_PREFIX.checked];

function stripPrefix(line) {
  for (const p of PREFIXES) if (line.startsWith(p)) return line.slice(p.length);
  return line;
}

// First non-blank body line without its list prefix, max 60 chars + "…".
export function preview(entry) {
  const body = entry && typeof entry.body === "string" ? entry.body : "";
  for (const line of body.split("\n")) {
    const text = stripPrefix(line).trim();
    if (text === "") continue;
    return text.length > MAX_PREVIEW ? text.slice(0, MAX_PREVIEW) + "…" : text;
  }
  return "";
}

function editLine(body, lineIndex, fn) {
  const lines = String(body ?? "").split("\n");
  const at = Math.round(Number(lineIndex));
  if (!Number.isFinite(at) || at < 0 || at >= lines.length) return String(body ?? "");
  lines[at] = fn(lines[at]);
  return lines.join("\n");
}

// ☐ <-> ☑ on that line only; out-of-range -> body unchanged.
export function toggleChecklistLine(body, lineIndex) {
  return editLine(body, lineIndex, (line) => {
    if (line.startsWith(LIST_PREFIX.checked)) return LIST_PREFIX.check + line.slice(LIST_PREFIX.checked.length);
    if (line.startsWith(LIST_PREFIX.check)) return LIST_PREFIX.checked + line.slice(LIST_PREFIX.check.length);
    return LIST_PREFIX.checked + line;
  });
}

// kind "bullet" | "check": same prefix toggles off, another list prefix is replaced, else added.
export function applyListPrefix(body, lineIndex, kind) {
  const prefix = kind === "check" ? LIST_PREFIX.check : LIST_PREFIX.bullet;
  return editLine(body, lineIndex, (line) => {
    if (kind === "check") {
      if (line.startsWith(LIST_PREFIX.checked)) return line.slice(LIST_PREFIX.checked.length);
      if (line.startsWith(LIST_PREFIX.check)) return line.slice(LIST_PREFIX.check.length);
      return prefix + stripPrefix(line);
    }
    if (line.startsWith(LIST_PREFIX.bullet)) return line.slice(LIST_PREFIX.bullet.length);
    return prefix + stripPrefix(line);
  });
}

// Number of "\n" before caret (caret clamped to 0..text.length).
export function lineIndexAt(text, caret) {
  const src = String(text ?? "");
  let pos = Math.round(Number(caret));
  if (!Number.isFinite(pos) || pos < 0) pos = 0;
  if (pos > src.length) pos = src.length;
  let line = 0;
  for (let i = 0; i < pos; i++) if (src[i] === "\n") line++;
  return line;
}

// Media-store refs of non-sticker media.
export function mediaRefs(entry) {
  const media = entry && Array.isArray(entry.media) ? entry.media : [];
  return media.filter((m) => m && m.kind !== "sticker" && typeof m.ref === "string" && m.ref !== "").map((m) => m.ref);
}

export function onDate(data, iso) {
  return normalize(data)
    .entries.filter((e) => e.iso === iso)
    .map((e) => ({ text: "ไดอารี่: " + (e.title || preview(e) || "ไม่มีหัวข้อ") }));
}

export const feature = {
  id: "diary",
  title: "ไดอารี่",
  group: "note",
  icon: "./planner/art/diary.webp",
  emoji: "📔",
  empty,
  normalize,
  onDate,
  quick: [{ label: "เขียนไดอารี่", run: (ctx) => requestNew(ctx) }],
  mount: (el, ctx) => mountList(el, ctx),
};
