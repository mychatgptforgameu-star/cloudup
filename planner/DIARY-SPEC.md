# Diary spec (planner feature `diary`, ไดอารี่)
Owner order 2026-12-14 (screenshot of a diary editor: light-blue page; top: back ‹, ⋯, blue pill "บันทึก"; date "13 ธ.ค., 2569 ▾"; round mood face top right; "หัวข้อ"; "เขียนเพิ่มเติมที่นี่..."; bottom toolbar of 9 line icons: stripes, image, star-list, smiley, Tt, list, tag, mic, pen): "ให้มีหน้าแบบนี้ ใช้งานได้จริง และเมนูด้านล่างทั้งหมด ... ใช้งานได้จริงทุกเมนู". Read `planner/SPEC.md` first; this file adds to it.

## Files and owners
| file | owner piece | what |
|---|---|---|
| `planner/features/diary-const.js` | Main (read-only) | MOODS, BGS, INK, SIZES, ALIGNS, DEFAULT_*, STICKERS, EMOJIS, LIST_PREFIX, MAX_* |
| `planner/media.js` + `tests/planner-media.test.mjs` | media (wave 1) | IndexedDB blob store |
| `planner/features/diary.js` + `tests/planner-diary.test.mjs` | model (wave 1) | model + feature object; `mount` = `mountList`, quick run = `requestNew` from `./diary-list.js` |
| `planner/features/diary-list.js` + `diary.css` + `tests/planner-diary-list.test.mjs` | list (wave 2) | list screen: `mountList(el, ctx) -> unmount`, `requestNew(ctx)` |
| `planner/features/diary-editor.js` + `diary-editor.css` + `tests/planner-diary-editor.test.mjs` | editor (wave 2) | the editor page (screenshot) |
| `planner/features/diary-tools.js` + `diary-tools.css` + `tests/planner-diary-tools.test.mjs` | tools (wave 1) | image, sticker, emoji, voice, drawing, media rendering |
| `planner/shell.js`, `registry.js`, `index.html`, `sw.js` | Main | ctx.media, ctx.setChrome, backup with media, wiring |

Import chain: diary.js -> diary-list.js -> diary-editor.js -> diary-tools.js -> diary-const.js. Every module must import in node without touching `document`/`window` at import time. Until a later piece lands, its file is a Main stub with the same exports.

## Media store — `planner/media.js`
```js
export const MEDIA_DB = "cloudup.media"; export const MEDIA_STORE = "blobs";
export function createMediaStore(idb = globalThis.indexedDB) // -> store below; never throws
// store.persistent: true when IndexedDB opened, false = in-memory Map fallback (private mode / node)
// store.put(blob) -> Promise<string>   id "m_" + uid()
// store.get(id) -> Promise<Blob|null>; store.remove(id) -> Promise<void> (missing id ok); store.keys() -> Promise<string[]>
// store.clear() -> Promise<void>
// store.exportMany(ids) -> Promise<{ [id]: { type, data } }>  (data = base64; unknown ids skipped)
// store.importMany(map) -> Promise<number>  (put each under ITS OWN id; bad entries skipped; returns count written)
export function blobToBase64(blob) -> Promise<string>; export function base64ToBlob(b64, type) -> Blob
export function compressImage(file, { maxSide = 1600, quality = 0.82 } = {}) -> Promise<Blob> // browser only
```
IndexedDB record: `{ id, type, blob }` keyed by `id` (keyPath "id"). If opening fails at any point, switch to the memory Map and keep working. `compressImage`: decode with `createImageBitmap` (fallback `Image` + object URL), scale longest side to <= maxSide, draw on canvas, `toBlob("image/jpeg", quality)`; when decoding fails return the original file if `file.size <= 8 MB`, else throw Error("image-too-big").

## ctx additions (Main, in shell.js)
- `ctx.media` = one shared media store for the whole page.
- `ctx.setChrome({ header, tabbar })`: `false` hides the shell page header (`.ps-page-head`) / tab bar (`#tabbar`); the shell restores both on unmount. The editor hides both while open.

## Diary data — section `"diary"`
```js
{ entries: [Entry] }
Entry = { id, iso /* "YYYY-MM-DD" */, title, body /* plain text, "\n" lines */, mood /* MOODS value */, bg /* BGS value */,
          style: { size: "s"|"m"|"l", color /* INK value */, bold: bool, align: "left"|"center"|"right" },
          tags: [string] /* trimmed, unique, max 20 chars each, max 10 */, media: [Media], created /* ms */, updated /* ms */ }
Media = { id, kind: "image"|"drawing"|"audio"|"sticker", ref /* media-store id, or sticker name */, dur? /* audio seconds */ }
```
List lines in body: `"• "` bullet, `"☐ "` open check, `"☑ "` done check (LIST_PREFIX).

## Model exports of `diary.js` (pure, node-safe)
`empty()`, `normalize(raw)`, `newEntry(iso, now)` (fresh Entry with defaults, not added), `saveEntry(data, entry, now)` (insert or replace by id, sets `updated`, `created` kept; an entry with blank title, blank body and no media is NOT saved: returns data unchanged), `deleteEntry(data, id)`, `sortedEntries(data)` (iso desc, then updated desc), `search(entries, q)` (title/body/tags contain q, case-insensitive; blank = all), `byTag(entries, tag)` (blank = all), `allTags(data)` (unique, `localeCompare(…, "th")` order), `preview(entry)` (first non-blank body line without list prefix, max 60 chars + "…"), `toggleChecklistLine(body, lineIndex)` (☐<->☑ on that line; other lines unchanged), `applyListPrefix(body, lineIndex, kind)` (kind "bullet"|"check": adds the prefix; if the line already has that prefix removes it; replaces a different list prefix), `lineIndexAt(text, caret)`, `mediaRefs(entry)` (refs of non-sticker media), `onDate(data, iso)` -> `[{ text: "ไดอารี่: " + (title || preview || "ไม่มีหัวข้อ") }]`.
Feature object: `{ id: "diary", title: "ไดอารี่", group: "note", icon: "./planner/art/diary.webp", emoji: "📔", ... }`, `quick: [{ label: "เขียนไดอารี่", run(ctx) }]`.

## Editor API — `diary-editor.js`
`openEditor(host, ctx, entry, { isNew, onClose }) -> close()`; `onClose(savedEntryOrNull)`. To save, the editor calls `ctx.store.set("diary", saveEntry(normalize(ctx.store.get("diary")), entry, Date.now()))` (import `saveEntry`, `deleteEntry`, `normalize`, `allTags`, `toggleChecklistLine`, `applyListPrefix`, `lineIndexAt`, `mediaRefs` from `./diary.js`).

## Tools API — `diary-tools.js`
`pickImages(ctx) -> Promise<Media[]>`, `pickSticker(ctx) -> Promise<string|null>`, `pickEmoji(ctx) -> Promise<string|null>`, `recordVoice(ctx) -> Promise<Media|null>`, `drawPad(ctx) -> Promise<Media|null>`, `renderMedia(item, ctx, { onRemove }) -> HTMLElement`, `releaseMedia(el)` (revokes object URLs made by renderMedia inside el), `formatDuration(sec) -> "m:ss"`, `pickMime(isTypeSupported) -> string` (first supported of "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "" ). Each overlay resolves `null` on ยกเลิก.

## Layers (z-index)
tab bar 40, editor page `.dy-editor` 45, editor panels 46, tool overlays `.dt-overlay` 55, ctx.sheet 60, toast 70.

## Art (Main)
`planner/art/diary.webp`, `mood-<happy|good|meh|sad|angry>.webp`, `st-<sticker name>.webp`. Code must work without them (`ctx.art` emoji fallback).
