// planner/features/weekly.js — weekly plan (Mon-Sun), one item per day slot, week goal.
// Data: { items: [{ id, iso, text, time, done }], goals: { "<week start Monday ISO>": "text" } }
// Model functions are pure: they never mutate their input and return a new data object.
import { isIso, todayIso, addDays, weekday, weekStart, weekDays, thaiDate, uid, TH_DAYS } from "../util.js";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function empty() {
  return { items: [], goals: {} };
}

function cleanTime(time) {
  const t = typeof time === "string" ? time.trim() : "";
  return TIME_RE.test(t) ? t : "";
}

function textOf(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Deep copy of one item, or null when it is unusable.
function repairItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id) return null;
  if (!isIso(raw.iso)) return null;
  const text = textOf(raw.text);
  if (raw.text !== undefined && raw.text !== null && typeof raw.text !== "string") return null;
  return { id, iso: raw.iso, text, time: cleanTime(raw.time), done: Boolean(raw.done) };
}

// Never throws; drops broken items and goals, fills defaults.
export function normalize(raw) {
  const out = empty();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const seen = new Set();
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      const item = repairItem(entry);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        out.items.push(item);
      }
    }
  }
  if (raw.goals && typeof raw.goals === "object" && !Array.isArray(raw.goals)) {
    for (const [key, value] of Object.entries(raw.goals)) {
      if (!isIso(key) || typeof value !== "string") continue;
      const text = value.trim();
      if (text) out.goals[weekStart(key)] = text;
    }
  }
  return out;
}

function copy(data) {
  const src = normalize(data);
  return { items: src.items.map((item) => ({ ...item })), goals: { ...src.goals } };
}

export function addItem(data, { iso, text, time } = {}) {
  const next = copy(data);
  const body = textOf(text);
  if (!body || !isIso(iso)) return next;
  next.items.push({ id: uid(), iso, text: body, time: cleanTime(time), done: false });
  return next;
}

export function editItem(data, id, patch = {}) {
  const next = copy(data);
  const index = next.items.findIndex((item) => item.id === id);
  if (index < 0) return next;
  const item = next.items[index];
  const body = textOf(patch.text);
  if (patch.text !== undefined && body) item.text = body;
  if (patch.iso !== undefined && isIso(patch.iso)) item.iso = patch.iso;
  if (patch.time !== undefined) item.time = cleanTime(patch.time);
  return next;
}

export function toggleItem(data, id) {
  const next = copy(data);
  const item = next.items.find((entry) => entry.id === id);
  if (item) item.done = !item.done;
  return next;
}

export function deleteItem(data, id) {
  const next = copy(data);
  next.items = next.items.filter((item) => item.id !== id);
  return next;
}

export function moveItem(data, id, iso) {
  const next = copy(data);
  if (!isIso(iso)) return next;
  const item = next.items.find((entry) => entry.id === id);
  if (item) item.iso = iso;
  return next;
}

// Sets the goal of a week (any ISO in it); blank text removes it.
export function setGoal(data, weekStartIso, text) {
  const next = copy(data);
  if (!isIso(weekStartIso)) return next;
  const key = weekStart(weekStartIso);
  const body = textOf(text);
  if (body) next.goals[key] = body;
  else delete next.goals[key];
  return next;
}

// "" sorts last, then by time, then by text.
function sortItems(items) {
  return items.slice().sort((a, b) => {
    const aLast = a.time === "" ? 1 : 0;
    const bLast = b.time === "" ? 1 : 0;
    if (aLast !== bLast) return aLast - bLast;
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    if (a.text !== b.text) return a.text < b.text ? -1 : 1;
    return 0;
  });
}

// One week for display; a bad iso means the current week.
export function weekView(data, anyIso) {
  const src = normalize(data);
  const start = isIso(anyIso) ? weekStart(anyIso) : weekStart(todayIso());
  const days = weekDays(start).map((iso) => {
    const items = sortItems(src.items.filter((item) => item.iso === iso));
    return { iso, items, done: items.filter((item) => item.done).length, total: items.length };
  });
  return { start, days, goal: src.goals[start] || "" };
}

// Moves the not-done items of one week to the same weekday of the target week; done items stay.
export function carryOver(data, fromWeekStart, toWeekStart) {
  const next = copy(data);
  if (!isIso(fromWeekStart) || !isIso(toWeekStart)) return next;
  const from = weekDays(fromWeekStart);
  const to = weekStart(toWeekStart);
  next.items = next.items.map((item) => {
    if (item.done || !from.includes(item.iso)) return item;
    return { ...item, iso: addDays(to, weekday(item.iso)) };
  });
  return next;
}

export function onDate(data, iso) {
  if (!isIso(iso)) return [];
  return normalize(data)
    .items.filter((item) => item.iso === iso)
    .map((item) => ({ text: item.text, done: item.done, time: item.time }));
}

// Add sheet shared by mount and the quick action; the store write re-renders.
function openAddSheet(ctx, data, iso) {
  return ctx
    .sheet({
      title: "เพิ่มแผน",
      fields: [
        { name: "text", label: "แผน", type: "text", value: "", required: true, placeholder: "ทำอะไร" },
        { name: "iso", label: "วันที่", type: "date", value: iso, required: true },
        { name: "time", label: "เวลา", type: "time", value: "" },
      ],
      submitLabel: "เพิ่ม",
    })
    .then((values) => {
      if (values) ctx.store.set("weekly", addItem(data, values));
    });
}

export const feature = {
  id: "weekly",
  title: "แพลนรายสัปดาห์",
  group: "plan",
  icon: "./planner/art/weekly.webp",
  emoji: "🗓️",
  empty,
  normalize,
  onDate,
  quick: [
    {
      label: "เพิ่มแผนวันนี้",
      run(ctx) {
        openAddSheet(ctx, feature.normalize(ctx.store.get("weekly")), ctx.today());
      },
    },
  ],
  mount(el, ctx) {
    const root = ctx.h("div", { class: "pf-weekly" });
    el.appendChild(root);
    let start = weekStart(ctx.today());
    let alive = true;

    const save = (next) => {
      ctx.store.set("weekly", next);
    };
    const data = () => feature.normalize(ctx.store.get("weekly"));

    const addTo = (iso) => openAddSheet(ctx, data(), iso);

    const openItem = (id) => {
      const item = data().items.find((entry) => entry.id === id);
      if (!item) return;
      ctx.sheet({ title: "แก้ไขแผน", fields: editFields(item), submitLabel: "บันทึก", danger: { label: "ลบ" } }).then(async (values) => {
        if (!alive || !values) return;
        if (values.__danger) return removeItem(id);
        save(editItem(data(), id, values));
      });
    };

    const removeItem = async (id) => {
      if (!(await ctx.confirm("ลบแผนนี้?"))) return;
      if (!alive) return;
      save(deleteItem(data(), id));
      ctx.toast("ลบแล้ว");
    };

    const carryWeek = () => {
      const week = weekView(data(), start);
      const notDone = week.days.reduce((sum, day) => sum + day.total - day.done, 0);
      const target = addDays(week.start, 7);
      ctx.confirm(`ย้ายงานที่ยังไม่เสร็จ ${notDone} รายการไปสัปดาห์หน้า?`).then((ok) => {
        if (!ok || !alive) return;
        start = target;
        save(carryOver(data(), week.start, target));
        ctx.toast(`ย้ายแล้ว ${notDone} รายการ`);
      });
    };

    const editGoal = (weekStartIso, current) => {
      ctx.sheet({
        title: "เป้าหมายสัปดาห์นี้",
        fields: [{ name: "text", label: "เป้าหมาย", type: "textarea", value: current, placeholder: "สัปดาห์นี้อยากทำอะไรให้ได้" }],
        submitLabel: "บันทึก",
      }).then((values) => {
        if (!alive || !values) return;
        save(setGoal(data(), weekStartIso, values.text));
      });
    };

    function render() {
      const scroll = typeof window !== "undefined" ? window.scrollY : 0;
      ctx.clear(root);
      const week = weekView(data(), start);
      const thisWeek = weekStart(ctx.today());

      const label = `${Number(week.start.slice(8))} - ${thaiDate(week.days[6].iso)}`;
      root.appendChild(
        ctx.h(
          "div",
          { class: "pf-weekly-nav p-row" },
          ctx.h("button", { class: "p-icon-btn", type: "button", "aria-label": "สัปดาห์ก่อน", onclick: () => { start = addDays(week.start, -7); render(); } }, "‹"),
          ctx.h("strong", { class: "pf-weekly-label p-grow", text: label }),
          ctx.h("button", { class: "p-icon-btn", type: "button", "aria-label": "สัปดาห์ถัดไป", onclick: () => { start = addDays(week.start, 7); render(); } }, "›")
        )
      );
      if (week.start !== thisWeek) {
        root.appendChild(
          ctx.h("button", { class: "p-btn small pf-weekly-today", type: "button", onclick: () => { start = thisWeek; render(); } }, "สัปดาห์นี้")
        );
      }

      root.appendChild(
        ctx.h(
          "button",
          { class: "p-card pf-weekly-goal", type: "button", onclick: () => editGoal(week.start, week.goal) },
          ctx.h("span", { class: "p-title", text: "เป้าหมายสัปดาห์นี้" }),
          ctx.h("span", { class: week.goal ? "pf-weekly-goal-text" : "pf-weekly-goal-text p-sub", text: week.goal || "แตะเพื่อตั้งเป้าหมาย" })
        )
      );

      if (!data().items.length && !Object.keys(data().goals).length) {
        root.appendChild(
          ctx.h(
            "div",
            { class: "p-empty" },
            ctx.art("empty-pets", "🗓️", ""),
            ctx.h("p", { class: "pf-weekly-hint" }, "ยังไม่มีแผนในสัปดาห์นี้"),
            ctx.h("button", { class: "p-btn primary", type: "button", onclick: () => addTo(week.start) }, "เพิ่มแผน")
          )
        );
        restore(scroll);
        return;
      }

      const today = ctx.today();
      for (const day of week.days) {
        const isToday = day.iso === today;
        root.appendChild(
          ctx.h(
            "section",
            { class: isToday ? "p-card pf-weekly-day pf-today" : "p-card pf-weekly-day" },
            ctx.h(
              "header",
              { class: "p-row pf-weekly-day-head" },
              ctx.h("span", { class: "p-title p-grow", text: `${TH_DAYS[weekday(day.iso)]} ${thaiDate(day.iso)}` }),
              day.total ? ctx.h("span", { class: "p-sub", text: `${day.done}/${day.total}` }) : null,
              ctx.h("button", { class: "p-icon-btn", type: "button", "aria-label": `เพิ่มแผนวัน${TH_DAYS[weekday(day.iso)]}`, onclick: () => addTo(day.iso) }, "+")
            ),
            day.items.length
              ? ctx.h(
                  "ul",
                  { class: "p-list" },
                  day.items.map((item) =>
                    ctx.h(
                      "li",
                      { class: "p-row pf-weekly-item" },
                      ctx.h("button", {
                        class: "p-check",
                        type: "button",
                        "aria-pressed": item.done ? "true" : "false",
                        "aria-label": item.done ? "ยกเลิกเสร็จ" : "ทำเครื่องหมายเสร็จ",
                        onclick: () => save(toggleItem(data(), item.id)),
                      }),
                      ctx.h(
                        "button",
                        { class: "pf-weekly-main p-grow p-row", type: "button", onclick: () => openItem(item.id) },
                        item.time ? ctx.h("span", { class: "p-chip", text: item.time }) : null,
                        ctx.h("span", { class: item.done ? "pf-weekly-text p-done" : "pf-weekly-text", text: item.text })
                      )
                    )
                  )
                )
              : ctx.h("p", { class: "p-sub pf-weekly-none", text: "ว่าง" })
          )
        );
      }

      root.appendChild(
        ctx.h("button", { class: "p-btn pf-weekly-carry", type: "button", onclick: () => carryWeek() }, "ย้ายงานที่ยังไม่เสร็จไปสัปดาห์หน้า")
      );
      restore(scroll);
    }

    function restore(scroll) {
      if (scroll && typeof window !== "undefined") window.scrollTo(0, scroll);
    }

    function editFields(item) {
      return [
        { name: "text", label: "แผน", type: "text", value: item.text, required: true, placeholder: "ทำอะไร" },
        { name: "iso", label: "วันที่", type: "date", value: item.iso, required: true },
        { name: "time", label: "เวลา", type: "time", value: item.time },
      ];
    }

    const stop = ctx.subscribe((section) => {
      if (alive && (section === "weekly" || section === null)) render();
    });
    render();

    return () => {
      alive = false;
      if (typeof stop === "function") stop();
      ctx.clear(root);
    };
  },
};
