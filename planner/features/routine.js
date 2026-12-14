// planner/features/routine.js — รูทีนเป้าหมายเล็กๆ: small daily habits, tick per day, streaks.
// Model functions are pure (never mutate, always return a new data object) and importable in node.
import { h, clear } from "../dom.js";
import { todayIso, isIso, weekday, weekDays, addDays, thaiDate, TH_DAYS_SHORT, uid } from "../util.js";

const EMOJIS = ["🌱", "💧", "📖", "🏃", "🧘", "🛏️", "🍎", "🦷", "💊", "✍️"];
const DEFAULT_EMOJI = "🌱";
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function empty() {
  return { habits: [] };
}

// Weekday numbers 0..6, unique, sorted, non-empty (blank -> all week).
function cleanDays(raw) {
  const list = Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : [];
  const uniq = [...new Set(list)].sort((a, b) => a - b);
  return uniq.length ? uniq : [...ALL_DAYS];
}

function cleanLog(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, val] of Object.entries(raw)) if (isIso(key) && val === true) out[key] = true;
  return out;
}

function cleanHabit(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.name !== "string" || !raw.name.trim()) return null;
  return {
    id: raw.id,
    name: raw.name.trim(),
    emoji: typeof raw.emoji === "string" && raw.emoji.trim() ? raw.emoji.trim() : DEFAULT_EMOJI,
    days: cleanDays(raw.days),
    log: cleanLog(raw.log),
    created: isIso(raw.created) ? raw.created : "",
  };
}

// Never throws; drops bad items, fills defaults, keeps good ones (first id wins).
function normalize(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.habits)) return empty();
  const seen = new Set();
  const habits = [];
  for (const item of raw.habits) {
    const habit = cleanHabit(item);
    if (!habit || seen.has(habit.id)) continue;
    seen.add(habit.id);
    habits.push(habit);
  }
  return { habits };
}

export function addHabit(data, input, today) {
  const base = normalize(data);
  const name = input && typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return base;
  const habit = {
    id: uid(),
    name,
    emoji: input && typeof input.emoji === "string" && input.emoji.trim() ? input.emoji.trim() : DEFAULT_EMOJI,
    days: cleanDays(input ? input.days : undefined),
    log: {},
    created: isIso(today) ? today : todayIso(),
  };
  return { habits: [...base.habits, habit] };
}

export function editHabit(data, id, patch) {
  const base = normalize(data);
  const p = patch && typeof patch === "object" ? patch : {};
  return {
    habits: base.habits.map((habit) => {
      if (habit.id !== id) return habit;
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : habit.name;
      const emoji = typeof p.emoji === "string" && p.emoji.trim() ? p.emoji.trim() : habit.emoji;
      const days = p.days === undefined ? habit.days : cleanDays(p.days);
      return { ...habit, name, emoji, days };
    }),
  };
}

export function deleteHabit(data, id) {
  const base = normalize(data);
  return { habits: base.habits.filter((habit) => habit.id !== id) };
}

export function toggleDay(data, id, iso, today) {
  const base = normalize(data);
  if (!isIso(iso)) return base;
  if (isIso(today) && iso > today) return base;
  return {
    habits: base.habits.map((habit) => {
      if (habit.id !== id) return habit;
      const log = { ...habit.log };
      if (log[iso]) delete log[iso];
      else log[iso] = true;
      return { ...habit, log };
    }),
  };
}

export function isDue(habit, iso) {
  if (!habit || !Array.isArray(habit.days) || !isIso(iso)) return false;
  return habit.days.includes(weekday(iso));
}

// Consecutive due days ticked, ending today (or yesterday when today is due but not ticked),
// skipping not-due days.
export function streak(habit, today) {
  if (!habit || !isIso(today)) return 0;
  const log = habit.log && typeof habit.log === "object" ? habit.log : {};
  let iso = isDue(habit, today) && !log[today] ? addDays(today, -1) : today;
  let count = 0;
  for (let guard = 0; guard < 400; guard += 1) {
    if (!isDue(habit, iso)) {
      iso = addDays(iso, -1);
      continue;
    }
    if (!log[iso]) break;
    count += 1;
    iso = addDays(iso, -1);
  }
  return count;
}

export function weekStats(habit, iso) {
  const stats = { done: 0, due: 0 };
  if (!habit || !isIso(iso)) return stats;
  const log = habit.log && typeof habit.log === "object" ? habit.log : {};
  for (const day of weekDays(iso)) {
    if (!isDue(habit, day)) continue;
    stats.due += 1;
    if (log[day]) stats.done += 1;
  }
  return stats;
}

export function dayProgress(data, iso) {
  const progress = { done: 0, due: 0 };
  if (!isIso(iso)) return progress;
  for (const habit of normalize(data).habits) {
    if (!isDue(habit, iso)) continue;
    progress.due += 1;
    if (habit.log[iso]) progress.done += 1;
  }
  return progress;
}

function onDate(raw, iso) {
  if (!isIso(iso)) return [];
  return normalize(raw)
    .habits.filter((habit) => isDue(habit, iso))
    .map((habit) => ({ text: `${habit.emoji} ${habit.name}`, done: Boolean(habit.log[iso]) }));
}

function mount(el, ctx) {
  const today = ctx.today();
  let selected = today;
  let data = normalize(ctx.store.get("routine"));
  let suppress = false;

  function save(next) {
    data = next;
    suppress = true;
    ctx.store.set(feature.id, next);
    suppress = false;
    render();
  }

  function toggle(habit, iso) {
    if (iso > today) return;
    save(toggleDay(data, habit.id, iso, today));
  }

  function openSheet(habit) {
    ctx
      .sheet({
        title: habit ? "แก้นิสัย" : "เพิ่มนิสัยใหม่",
        fields: [
          { name: "name", label: "ชื่อนิสัย", type: "text", required: true, placeholder: "เช่น ดื่มน้ำ 8 แก้ว", value: habit ? habit.name : "" },
          { name: "emoji", label: "ไอคอน", type: "select", options: EMOJIS.map((e) => ({ value: e, label: e })), value: habit ? habit.emoji : DEFAULT_EMOJI },
          { name: "days", label: "วันที่ทำ", type: "days", value: habit ? [...habit.days] : [...ALL_DAYS] },
        ],
        submitLabel: habit ? "บันทึก" : "เพิ่ม",
        danger: habit ? { label: "ลบนิสัย" } : undefined,
      })
      .then((values) => {
        if (!values) return;
        if (values.__danger) {
          ctx.confirm(`ลบ "${habit.name}" ใช่ไหม`).then((ok) => {
            if (ok) save(deleteHabit(data, habit.id));
          });
          return;
        }
        save(habit ? editHabit(data, habit.id, values) : addHabit(data, values, today));
      });
  }

  const root = h("div", { class: "pf-routine" });
  el.appendChild(root);

  const unsubscribe = ctx.subscribe(() => {
    if (suppress) return;
    render();
  });

  function render() {
    data = normalize(ctx.store.get("routine"));
    const scrollY = typeof window !== "undefined" ? window.scrollY || 0 : 0;
    const scrollTop = el.scrollTop || 0;
    clear(root);

    const progress = dayProgress(data, today);
    root.appendChild(
      h(
        "section",
        { class: "p-card" },
        h(
          "div",
          { class: "p-row" },
          h("div", { class: "p-grow" }, h("h2", { class: "p-title" }, "วันนี้"), h("p", { class: "p-sub" }, thaiDate(today, true))),
          h("span", { class: "rt-count p-sub" }, `${progress.done}/${progress.due}`),
        ),
        h(
          "div",
          {
            class: "p-progress",
            role: "progressbar",
            "aria-label": "ความคืบหน้าวันนี้",
            "aria-valuemin": "0",
            "aria-valuemax": String(progress.due),
            "aria-valuenow": String(progress.done),
          },
          h("i", { style: `width:${progress.due ? Math.round((progress.done / progress.due) * 100) : 0}%` }),
        ),
      ),
    );

    const strip = h("div", { class: "rt-strip", role: "group", "aria-label": "เลือกวันในสัปดาห์" });
    for (const day of weekDays(today)) {
      const dayProg = dayProgress(data, day);
      const state = dayProg.due > 0 && dayProg.done >= dayProg.due ? "all" : dayProg.done > 0 ? "some" : "none";
      const on = day === selected;
      strip.appendChild(
        h(
          "button",
          {
            class: `rt-day${on ? " on" : ""}`,
            type: "button",
            "aria-pressed": on ? "true" : "false",
            "aria-label": `${TH_DAYS_SHORT[weekday(day)]} ${thaiDate(day)}`,
            onclick: () => {
              selected = day;
              render();
            },
          },
          h("span", { class: "rt-dow" }, TH_DAYS_SHORT[weekday(day)]),
          h("span", { class: "rt-date" }, String(Number(day.slice(8)))),
          h("span", { class: `rt-dot rt-${state}` }),
        ),
      );
    }
    root.appendChild(strip);

    if (!data.habits.length) {
      root.appendChild(
        h(
          "div",
          { class: "p-empty" },
          ctx.art("empty-pets", "🌱", ""),
          h("p", null, "ยังไม่มีนิสัยเลย เริ่มสร้างนิสัยเล็กๆ ที่ทำได้ทุกวัน"),
          h("button", { class: "p-btn primary", type: "button", onclick: () => openSheet(null) }, "เพิ่มนิสัย"),
        ),
      );
      el.scrollTop = scrollTop;
      if (typeof window !== "undefined" && window.scrollY !== scrollY) window.scrollTo(0, scrollY);
      return;
    }

    const dueHabits = data.habits.filter((habit) => isDue(habit, selected));
    const selectedCard = h("section", { class: "p-card p-stack" });
    selectedCard.appendChild(h("h2", { class: "p-title" }, `นิสัยวันที่ ${thaiDate(selected)}`));
    if (!dueHabits.length) {
      selectedCard.appendChild(h("p", { class: "p-sub" }, "วันนี้ไม่มีนิสัยที่ต้องทำ"));
    } else {
      const list = h("ul", { class: "p-list" });
      for (const habit of dueHabits) {
        const done = Boolean(habit.log[selected]);
        const future = selected > today;
        const days = streak(habit, today);
        list.appendChild(
          h(
            "li",
            { class: "rt-row" },
            h("span", { class: "rt-emoji" }, habit.emoji),
            h("span", { class: `p-grow rt-name${done ? " p-done" : ""}` }, habit.name),
            days > 0 ? h("span", { class: "p-chip rt-chip" }, `🔥 ${days} วัน`) : null,
            h("button", {
              class: "p-check",
              type: "button",
              "aria-pressed": done ? "true" : "false",
              disabled: future,
              "aria-label": `${done ? "ยกเลิก" : "ทำ"} ${habit.name}`,
              onclick: () => toggle(habit, selected),
            }),
          ),
        );
      }
      selectedCard.appendChild(list);
    }
    root.appendChild(selectedCard);

    const allCard = h("section", { class: "p-card p-stack" });
    allCard.appendChild(h("h2", { class: "p-title" }, "ทุกนิสัย"));
    const allList = h("ul", { class: "p-list" });
    for (const habit of data.habits) {
      const chips = h("span", { class: "rt-chips" });
      for (let d = 0; d < 7; d += 1) {
        chips.appendChild(h("span", { class: `p-chip rt-mini${habit.days.includes(d) ? " on" : ""}` }, TH_DAYS_SHORT[d]));
      }
      allList.appendChild(
        h(
          "li",
          { class: "rt-row" },
          h("span", { class: "rt-emoji" }, habit.emoji),
          h("span", { class: "p-grow rt-name" }, habit.name),
          chips,
          h("button", { class: "p-icon-btn rt-edit", type: "button", "aria-label": `แก้ ${habit.name}`, onclick: () => openSheet(habit) }, "✏️"),
        ),
      );
    }
    allCard.appendChild(allList);
    allCard.appendChild(h("button", { class: "p-btn primary rt-add", type: "button", onclick: () => openSheet(null) }, "➕ เพิ่มนิสัย"));
    root.appendChild(allCard);

    el.scrollTop = scrollTop;
    if (typeof window !== "undefined" && window.scrollY !== scrollY) window.scrollTo(0, scrollY);
  }

  render();

  return () => {
    unsubscribe();
    clear(el);
  };
}

export const feature = {
  id: "routine",
  title: "รูทีนเป้าหมายเล็กๆ",
  group: "plan",
  icon: "./planner/art/routine.webp",
  emoji: "🌱",
  empty,
  normalize,
  onDate,
  mount,
};
