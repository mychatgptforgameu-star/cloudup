# Planner spec (CloudUp web app)
Owner order 2026-12-14: add a felt-craft planner (screenshot: cream page, white rounded cards, cute felt icons, felt meadow at the bottom, tab bar ปฏิทิน / แพลน / + / โน้ตด่วน / เมนู) INTO the CloudUp web page; "ใช้งานจริงได้ทุกเมนู" = every menu must really work. All UI text Thai. Data stays on the phone (localStorage), offline.

## Stack
Plain ES modules, no build step, no dependencies. Tests: `node --test tests/` (node 20+). Pure model code must import cleanly in node (no `document`/`window` at import time).

## Shared files (written by Main, read-only for feature pieces)
- `planner/dom.js`: `h(tag, props, ...children)`, `clear(el)`.
- `planner/util.js`: `todayIso, isIso, parseIso, addDays, weekday (0=Mon..6=Sun), weekStart, weekDays, monthKey, addMonths, daysInMonth, dayInMonth(key, day) (clamped), daysBetween, thaiDate(iso, long), thaiMonth(key), TH_DAYS, TH_DAYS_SHORT, TH_MONTHS, TH_MONTHS_SHORT, money(n), parseMoney(text), uid(), clamp`.
- `planner/store.js`: `createStore(storage)` -> `{get(section) (deep copy or undefined), set(section, value) -> bool, update(section, fn), subscribe(fn(section)) -> unsubscribe, exportAll(), importAll(obj) (throws Error("bad-backup")), clearAll()}`; key `cloudup.planner.v1`.
- `planner/base.css`: tokens `--p-bg --p-card --p-ink --p-text --p-muted --p-line --p-green --p-green-dark --p-green-soft --p-pink --p-pink-soft --p-yellow --p-yellow-soft --p-blue --p-blue-soft --p-red --p-radius --p-shadow`; classes `.p-card .p-row .p-grow .p-stack .p-title .p-sub .p-btn(.primary .danger .ghost .small) .p-icon-btn .p-chip(.on) .p-check[aria-pressed] .p-done .p-progress>i .p-empty .p-list .p-input .p-money`.
- `planner/registry.js`: `FEATURES` (order: matrix, routine, bills, weekly, reading, savings, notes, events), `FEATURE_CSS`, `featureById(id)`.

## Feature module contract — `planner/features/<id>.js`
```js
export const feature = {
  id, title, group,        // group: "plan" | "note" (shown in the plan grid) | "tab" (own tab: notes, events)
  icon: "./planner/art/<id>.webp", emoji,   // emoji = fallback when the icon fails to load
  empty(),                 // fresh data object
  normalize(raw),          // never throws; repairs/filters bad or old data; undefined/garbage -> empty()
  onDate(data, iso),       // [{ text, done? (bool), time? "HH:MM" }] for the calendar day `iso`; data is normalized
  quick,                   // optional [{ label, run(ctx) }] shown in the + sheet
  mount(el, ctx),          // render into el; returns unmount()
};
```
Also export the pure model functions (add/edit/delete/toggle/compute) by name so tests can import them. Model functions never mutate their input: they return a new data object.

`ctx` (made by the core shell):
- `store`; read `feature.normalize(ctx.store.get(feature.id))`, write `ctx.store.set(feature.id, data)`.
- `h`, `clear` (from dom.js), `today()` -> ISO string, `navigate(hash)`.
- `sheet({ title, fields, submitLabel, danger })` -> Promise of values object | null (cancel) | `{ __danger: true }` (danger button pressed). `fields`: `[{ name, label, type: "text"|"textarea"|"number"|"money"|"date"|"time"|"select"|"color"|"days", value, options: [{value,label}] (select), required, min, max, step, placeholder }]`. Values: text/textarea/select/color/date/time -> string (trimmed); number/money -> Number (money parsed with parseMoney; blank -> null); days -> array of weekday numbers 0..6. `color` options come from `options` (values are css colors). Required fields block submit. `danger`: `{ label }` optional (e.g. "ลบ").
- `confirm(text)` -> Promise<bool>; `toast(text)`.
- `subscribe(fn)` = store.subscribe, auto-removed on unmount by the shell.
- `collectDay(iso)` -> `[{ id, title, emoji, icon, items }]`: every feature (events included) whose `onDate(normalize(data), iso)` is non-empty, in FEATURES order. Used by the calendar.
- `art(name, emoji, cls)` -> an `<img class="cls">` of `./planner/art/<name>.webp` that swaps to a `<span class="cls p-emoji">emoji</span>` when the file fails (use for any icon).

Rendering: the shell draws the page header (back arrow, icon, title); the feature fills only the body `el`. Root element of a feature body gets class `pf-<id>`; all feature CSS lives in `planner/features/<id>.css` scoped under `.pf-<id>`. Use base.css classes and tokens; no new colors outside the tokens except tiny tints. Mobile first: width 320-520 px, tap targets >= 40 px, no horizontal scroll. Re-render on every data change (simple full re-render is fine). Keep the user's scroll position on re-render.

## Features
| id | Thai title | group | what it does |
|---|---|---|---|
| matrix | ตารางความสำคัญ | plan | Eisenhower 4 quadrants, tasks |
| routine | รูทีนเป้าหมายเล็กๆ | plan | small daily habits, tick per day, streaks |
| bills | บิลค่าใช้จ่ายรายเดือน | plan | monthly bills, paid/unpaid per month, totals |
| weekly | แพลนรายสัปดาห์ | plan | Mon-Sun plan, items per day, week goal |
| reading | บันทึกการอ่าน | note | books, pages progress, reading sessions |
| savings | ตารางออมเงิน | note | saving goals, deposits, fill-in grid |
| notes | โน้ตด่วน | tab | quick notes, colors, pin, search |
| events | ปฏิทิน | tab | month calendar: own events + every feature's onDate |

## Core shell (routes, hash based)
`#/plan` (default) grid "เลือกเทมเพลตที่คุณชอบ": group "อัพขึ้นอากาศ" (cards อัปรูป/วิดีโอ, ไฟล์อื่น, ดูไฟล์ -> existing upload screen and `#files`), group "วางแผน" (group plan), group "บันทึก" (group note). `#/f/<id>` feature page. `#/calendar` = events feature. `#/notes` = notes feature. `#/menu` backup/restore/clear + upload links. `#/upload` existing upload screen. `#files` existing files screen (unchanged hash). Bottom tab bar: ปฏิทิน, แพลน, + (green, opens quick sheet), โน้ตด่วน, เมนู.

## Art (Main makes with Higgsfield)
`planner/art/<id>.webp` (8 icons, transparent, ~256 px), `planner/art/tab-<calendar|plan|notes|menu>.webp`, `planner/art/up-<media|files|browse>.webp`, `planner/art/meadow.webp` (bottom backdrop), `planner/art/empty.webp` (empty state). Code must work when any art file is missing (emoji fallback via `onerror`).

## Shell API — `planner/shell.js` (piece "shell"; used by app.js, piece "integrate")
- `parseRoute(hash)` -> `{ name, id }`: "" / "#" / "#/plan" / unknown -> `{name:"plan"}`; "#/f/<id>" known id of group plan|note -> `{name:"feature", id}` (unknown id -> plan); "#/calendar"; "#/notes"; "#/menu"; "#/upload"; "#files" -> `{name:"files"}`.
- `createPlanner({ root, tabbar, store, features, hooks })` -> `{ render(route), hide(), setActive(route) }`. `root` = `#planner-screen` (shell owns its children), `tabbar` = `#tabbar` (shell fills it once). `render(route)` handles plan/feature/calendar/notes/menu, shows root; `hide()` unmounts the feature and hides root; `setActive(route)` marks the tab (plan+feature -> แพลน, calendar -> ปฏิทิน, notes -> โน้ตด่วน, menu -> เมนู, upload/files -> none).
- `hooks` (from app.js): `openUpload()` (go to #/upload), `openFiles()` (go to #files), `pickMedia()` / `pickFiles()` (click the hidden file inputs; must run inside the same click handler), `queueFiles(files)` (add File objects to the upload list), `uploadSummary()` -> `{ total, done, active }`.
- DOM ids added by integrate: `<main id="planner-screen" class="ps-root" hidden>` inside `.shell` after `#status-line`; `<nav id="tabbar" class="ps-tabbar" aria-label="เมนูหลัก">` as the last element before the script. CSS order in `<head>`: style.css, planner/base.css, planner/shell.css, then the 8 `planner/features/<id>.css`.
- `document.body.dataset.route` = route name (set by app.js) drives the backdrop: upload -> dogs photo `bg-dogs.webp`; files -> none; others -> `planner/art/meadow.webp`.
- Layers: tab bar z 40 (fixed bottom, height 68 px + safe area), upload `.actions` sticky above it, `#preview` 50, sheet 60, toast 70.
