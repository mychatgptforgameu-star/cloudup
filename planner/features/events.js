// planner/features/events.js — calendar tab: own events plus every feature's day items.
// Model functions are pure (never mutate input); UI is a full re-render of the month grid.
import { h, clear } from "../dom.js";
import { isIso, weekday, weekStart, addDays, addMonths, monthKey, daysInMonth, thaiDate, thaiMonth, TH_DAYS, TH_DAYS_SHORT, uid } from "../util.js";

export const EVENT_COLORS = [
  { value: "#8dbf4e", label: "เขียว" },
  { value: "#f4a7b0", label: "ชมพู" },
  { value: "#ffd97a", label: "เหลือง" },
  { value: "#9cc9e8", label: "ฟ้า" },
  { value: "#c9a0dc", label: "ม่วง" },
];
const COLOR_VALUES = new Set(EVENT_COLORS.map((c) => c.value));
const REPEATS = ["none", "yearly", "monthly", "weekly"];
const REPEAT_OPTIONS = [
  { value: "none", label: "ไม่ซ้ำ" },
  { value: "weekly", label: "ทุกสัปดาห์" },
  { value: "monthly", label: "ทุกเดือน" },
  { value: "yearly", label: "ทุกปี" },
];

const isTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const blank = () => ({ events: [] });

function repairEvent(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.id !== "string" || !raw.id.trim()) return null;
  if (!isIso(raw.iso)) return null;
  if (typeof raw.text !== "string" || !raw.text.trim()) return null;
  return {
    id: raw.id.trim(),
    iso: raw.iso,
    time: isTime(raw.time) ? raw.time : "",
    text: raw.text.trim(),
    color: COLOR_VALUES.has(raw.color) ? raw.color : EVENT_COLORS[0].value,
    repeat: REPEATS.includes(raw.repeat) ? raw.repeat : "none",
  };
}

export function normalize(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.events)) return blank();
  const seen = new Set();
  const events = [];
  for (const item of raw.events) {
    const fixed = repairEvent(item);
    if (!fixed || seen.has(fixed.id)) continue;
    seen.add(fixed.id);
    events.push(fixed);
  }
  return { events };
}

function fieldsOf(input) {
  const src = input && typeof input === "object" ? input : {};
  const text = typeof src.text === "string" ? src.text.trim() : "";
  if (!text || !isIso(src.iso)) return null;
  return {
    iso: src.iso,
    time: isTime(src.time) ? src.time : "",
    text,
    color: COLOR_VALUES.has(src.color) ? src.color : EVENT_COLORS[0].value,
    repeat: REPEATS.includes(src.repeat) ? src.repeat : "none",
  };
}

export function addEvent(data, input) {
  const fields = fieldsOf(input);
  if (!fields) return data;
  const base = data && Array.isArray(data.events) ? data : blank();
  return { events: [...base.events.map((e) => ({ ...e })), { id: uid(), ...fields }] };
}

export function editEvent(data, id, patch) {
  const base = data && Array.isArray(data.events) ? data : blank();
  const current = base.events.find((e) => e.id === id);
  if (!current) return data;
  const src = patch && typeof patch === "object" ? patch : {};
  const text = typeof src.text === "string" && src.text.trim() ? src.text.trim() : current.text;
  const iso = isIso(src.iso) ? src.iso : current.iso;
  return {
    events: base.events.map((e) =>
      e.id === id
        ? {
            ...e,
            iso,
            text,
            time: isTime(src.time) ? src.time : current.time,
            color: COLOR_VALUES.has(src.color) ? src.color : current.color,
            repeat: REPEATS.includes(src.repeat) ? src.repeat : current.repeat,
          }
        : { ...e }
    ),
  };
}

export function deleteEvent(data, id) {
  const base = data && Array.isArray(data.events) ? data : blank();
  return { events: base.events.filter((e) => e.id !== id).map((e) => ({ ...e })) };
}

export function occursOn(event, iso) {
  if (!event || !isIso(event.iso) || !isIso(iso)) return false;
  if (iso < event.iso) return false;
  const monthDay = event.iso.slice(5);
  const target = iso.slice(5);
  switch (event.repeat) {
    case "yearly":
      if (monthDay === "02-29") return target === "02-29" || (target === "02-28" && !isLeap(Number(iso.slice(0, 4))));
      return target === monthDay;
    case "monthly": {
      const day = Math.min(Number(event.iso.slice(8)), daysInMonth(monthKey(iso)));
      return Number(iso.slice(8)) === day;
    }
    case "weekly":
      return weekday(iso) === weekday(event.iso);
    default:
      return iso === event.iso;
  }
}

export function eventsOn(data, iso) {
  const list = (data && Array.isArray(data.events) ? data.events : [])
    .filter((e) => occursOn(e, iso))
    .map((e) => ({ ...e }));
  return list.sort((a, b) => (a.time || "").localeCompare(b.time || ""));
}

// 6 rows x 7 cells of ISO days, weeks start Monday; other months included.
export function monthGrid(key) {
  const start = weekStart(`${key}-01`);
  const rows = [];
  for (let r = 0; r < 6; r += 1) {
    const row = [];
    for (let c = 0; c < 7; c += 1) row.push(addDays(start, r * 7 + c));
    rows.push(row);
  }
  return rows;
}

function openSheet(ctx, event, defaultIso) {
  return ctx.sheet({
    title: event ? "แก้ไขนัดหมาย" : "เพิ่มนัดหมาย",
    submitLabel: "บันทึก",
    danger: event ? { label: "ลบ" } : undefined,
    fields: [
      { name: "text", label: "นัดหมาย", type: "text", value: event ? event.text : "", required: true, placeholder: "เช่น ไปหาหมอ" },
      { name: "iso", label: "วันที่", type: "date", value: event ? event.iso : defaultIso, required: true },
      { name: "time", label: "เวลา", type: "time", value: event ? event.time : "" },
      { name: "color", label: "สี", type: "color", value: event ? event.color : EVENT_COLORS[0].value, options: EVENT_COLORS },
      { name: "repeat", label: "ทำซ้ำ", type: "select", value: event ? event.repeat : "none", options: REPEAT_OPTIONS },
    ],
  });
}

async function quickAdd(ctx) {
  const data = feature.normalize(ctx.store.get("events"));
  const values = await openSheet(ctx, null, ctx.today());
  if (!values || values.__danger) return;
  const next = addEvent(data, values);
  if (next === data) return;
  ctx.store.set("events", next);
  ctx.toast("เพิ่มนัดแล้ว");
}

function dotsFor(info) {
  const dots = [];
  for (const event of info.own.slice(0, 3)) dots.push(h("i", { class: "pf-events-dot", style: `background:${event.color}` }));
  if (dots.length < 3 && info.cross) dots.push(h("i", { class: "pf-events-dot ink" }));
  return dots.length ? h("span", { class: "pf-events-dots", "aria-hidden": "true" }, dots) : null;
}

export const feature = {
  id: "events",
  title: "ปฏิทิน",
  group: "tab",
  icon: "./planner/art/events.webp",
  emoji: "📅",
  empty() {
    return blank();
  },
  normalize,
  onDate(data, iso) {
    return eventsOn(data, iso).map((e) => ({ text: e.text, time: e.time, done: false }));
  },
  quick: [{ label: "เพิ่มนัดหมาย", run: quickAdd }],
  mount(el, ctx) {
    const root = h("div", { class: "pf-events" });
    el.appendChild(root);
    const first = ctx.today();
    const view = { key: monthKey(first), selected: first };

    const stored = feature.normalize(ctx.store.get("events"));
    const storedRaw = ctx.store.get("events");
    if (JSON.stringify(storedRaw && storedRaw.events) !== JSON.stringify(stored.events)) ctx.store.set("events", stored);

    const off = ctx.subscribe(() => render());

    async function addHere() {
      const data = feature.normalize(ctx.store.get("events"));
      const values = await openSheet(ctx, null, view.selected);
      if (!values || values.__danger) return;
      const next = addEvent(data, values);
      if (next === data) return;
      view.selected = values.iso;
      view.key = monthKey(values.iso);
      ctx.store.set("events", next);
      ctx.toast("เพิ่มนัดแล้ว");
    }

    async function editOne(event) {
      const data = feature.normalize(ctx.store.get("events"));
      const values = await openSheet(ctx, event, event.iso);
      if (!values) return;
      if (values.__danger) {
        if (await ctx.confirm(`ลบนัดหมาย “${event.text}” ไหม?`)) ctx.store.set("events", deleteEvent(data, event.id));
        return;
      }
      const next = editEvent(data, event.id, values);
      if (next === data) return;
      view.selected = values.iso;
      view.key = monthKey(values.iso);
      ctx.store.set("events", next);
      ctx.toast("บันทึกแล้ว");
    }

    function shiftMonth(step) {
      view.key = addMonths(view.key, step);
      render();
    }

    function goToday() {
      view.selected = ctx.today();
      view.key = monthKey(view.selected);
      render();
    }

    function render() {
      const y = typeof window !== "undefined" ? window.scrollY : 0;
      const data = feature.normalize(ctx.store.get("events"));
      const today = ctx.today();
      const iso = view.selected;
      clear(root);

      const cells = monthGrid(view.key).flat();
      const dayInfo = new Map();
      for (const cell of cells) {
        dayInfo.set(cell, {
          own: eventsOn(data, cell),
          cross: ctx.collectDay(cell).some((group) => group.id !== "events" && group.items && group.items.length),
        });
      }

      root.appendChild(
        h(
          "div",
          { class: "pf-events-head" },
          h("button", { class: "p-icon-btn", type: "button", "aria-label": "เดือนก่อน", onclick: () => shiftMonth(-1) }, "‹"),
          h("div", { class: "pf-events-title" }, thaiMonth(view.key)),
          h("button", { class: "p-icon-btn", type: "button", "aria-label": "เดือนถัดไป", onclick: () => shiftMonth(1) }, "›"),
          h("button", { class: "p-btn small ghost", type: "button", onclick: goToday }, "วันนี้")
        )
      );

      root.appendChild(
        h("div", { class: "pf-events-week", "aria-hidden": "true" }, TH_DAYS_SHORT.map((day) => h("span", null, day)))
      );

      root.appendChild(
        h(
          "div",
          { class: "pf-events-grid", role: "grid" },
          cells.map((cell) => {
            const info = dayInfo.get(cell);
            const cls =
              "pf-events-day" +
              (monthKey(cell) !== view.key ? " other" : "") +
              (cell === today ? " today" : "") +
              (cell === iso ? " sel" : "");
            return h(
              "button",
              {
                type: "button",
                class: cls,
                role: "gridcell",
                "aria-label": thaiDate(cell, true),
                "aria-pressed": cell === iso ? "true" : "false",
                onclick: () => {
                  view.selected = cell;
                  if (monthKey(cell) !== view.key) view.key = monthKey(cell);
                  render();
                },
              },
              h("span", { class: "pf-events-num" }, String(Number(cell.slice(8)))),
              dotsFor(info)
            );
          })
        )
      );

      const own = eventsOn(data, iso);
      root.appendChild(
        h(
          "div",
          { class: "p-card p-stack" },
          h("div", { class: "pf-events-daytitle" }, `${thaiDate(iso, true)} ${TH_DAYS[weekday(iso)]}`),
          data.events.length === 0
            ? h(
                "div",
                { class: "p-empty" },
                ctx.art("empty-pets", "📅", ""),
                h("p", { class: "p-sub" }, "ยังไม่มีนัดหมาย แตะด้านล่างเพื่อเพิ่ม")
              )
            : own.length === 0
              ? h("p", { class: "p-sub" }, "ไม่มีนัดหมายวันนี้")
              : h(
                  "div",
                  { class: "pf-events-list" },
                  own.map((event) =>
                    h(
                      "button",
                      { type: "button", class: "pf-events-ev", onclick: () => editOne(event) },
                      h("span", { class: "pf-events-bar", style: `background:${event.color}` }),
                      event.time ? h("span", { class: "pf-events-time" }, event.time) : null,
                      h("span", { class: "pf-events-text" }, event.text)
                    )
                  )
                ),
          h("button", { type: "button", class: "p-btn primary pf-events-add", onclick: addHere }, "+ เพิ่มนัดหมาย")
        )
      );

      const groups = ctx.collectDay(iso).filter((group) => group.id !== "events");
      if (groups.length) {
        root.appendChild(
          h(
            "div",
            { class: "p-stack" },
            groups.map((group) =>
              h(
                "div",
                { class: "p-card pf-events-group" },
                h(
                  "button",
                  {
                    type: "button",
                    class: "pf-events-grouphead",
                    onclick: () => ctx.navigate(group.id === "notes" ? "#/notes" : `#/f/${group.id}`),
                  },
                  ctx.art(group.id, group.emoji, "pf-events-ico"),
                  h("span", { class: "pf-events-gh-title" }, group.title)
                ),
                (group.items || []).map((item) =>
                  h(
                    "div",
                    { class: "pf-events-item" + (item.done ? " done" : "") },
                    item.done ? h("span", { class: "pf-events-tick" }, "✓") : null,
                    item.time ? h("span", { class: "pf-events-time" }, item.time) : null,
                    h("span", { class: "pf-events-text" }, item.text)
                  )
                )
              )
            )
          )
        );
      }

      if (typeof window !== "undefined") window.scrollTo(0, y);
    }

    render();
    return () => {
      off();
      clear(root);
    };
  },
};
