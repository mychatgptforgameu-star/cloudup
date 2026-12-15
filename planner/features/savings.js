// planner/features/savings.js — ตารางออมเงิน: saving goals, deposits/withdrawals, fill-in grid.
// Model functions are pure (never mutate input) and import free of DOM.
import { h, clear } from "../dom.js";
import { clamp, isIso, money, thaiDate, todayIso, uid } from "../util.js";

export const CELL_SIZES = [0, 10, 20, 30, 50, 100];
export const EMOJIS = ["🐷", "🏠", "✈️", "📱", "🎓", "💍", "🚗", "🎁"];
const MAX_HISTORY = 20;

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isAmount = (v) => typeof v === "number" && Number.isFinite(v) && v !== 0;
const text = (v) => (typeof v === "string" ? v.trim() : "");
const round2 = (n) => Math.round(n * 100) / 100;

// Short label for the small round cells: 950 -> "950", 1000 -> "1k", 1500 -> "1.5k", 2000000 -> "2M".
export function shortAmount(n) {
  const a = Math.abs(Number(n) || 0);
  const fmt = (v, unit) => String(Math.round(v * 10) / 10) + unit;
  if (a >= 1e6) return fmt(a / 1e6, "M");
  if (a >= 1e3) return fmt(a / 1e3, "k");
  return String(Math.round(a * 100) / 100);
}

function normalizeDeposit(raw, cells) {
  if (!isObj(raw) || !text(raw.id) || !isAmount(raw.amount) || !isIso(raw.iso)) return null;
  const cell = Number.isInteger(raw.cell) && raw.cell >= 0 && raw.cell < cells ? raw.cell : -1;
  return {
    id: text(raw.id),
    iso: raw.iso,
    amount: round2(raw.amount),
    note: text(raw.note),
    cell,
  };
}

function normalizeGoal(raw) {
  if (!isObj(raw) || !text(raw.id)) return null;
  const target = typeof raw.target === "number" && Number.isFinite(raw.target) && raw.target > 0 ? round2(raw.target) : 0;
  if (target <= 0) return null;
  const cells = CELL_SIZES.includes(raw.cells) ? raw.cells : 0;
  const deposits = Array.isArray(raw.deposits)
    ? raw.deposits.map((d) => normalizeDeposit(d, cells)).filter(Boolean)
    : [];
  return {
    id: text(raw.id),
    name: text(raw.name) || "เป้าหมาย",
    target,
    cells,
    emoji: EMOJIS.includes(raw.emoji) ? raw.emoji : EMOJIS[0],
    deposits,
    created: isIso(raw.created) ? raw.created : "",
  };
}

export function normalize(raw) {
  if (!isObj(raw) || !Array.isArray(raw.goals)) return empty();
  return { goals: raw.goals.map(normalizeGoal).filter(Boolean) };
}

export function empty() {
  return { goals: [] };
}

export function cellValue(goal) {
  if (!goal || !goal.cells) return 0;
  return Math.round(goal.target / goal.cells);
}

export function saved(goal) {
  if (!goal || !Array.isArray(goal.deposits)) return 0;
  return round2(goal.deposits.reduce((sum, d) => sum + (Number(d.amount) || 0), 0));
}

export function progress(goal) {
  if (!goal || !goal.target) return 0;
  return round2(clamp((saved(goal) / goal.target) * 100, 0, 100));
}

export function addGoal(data, values, today) {
  const base = normalize(data);
  const src = isObj(values) ? values : {};
  const name = text(src.name);
  const target = Number(src.target);
  if (!name || !Number.isFinite(target) || target <= 0) return base;
  const goal = {
    id: uid(),
    name,
    target: round2(target),
    cells: CELL_SIZES.includes(src.cells) ? src.cells : 0,
    emoji: EMOJIS.includes(src.emoji) ? src.emoji : EMOJIS[0],
    deposits: [],
    created: isIso(today) ? today : "",
  };
  return { goals: [...base.goals, goal] };
}

export function editGoal(data, goalId, values) {
  const base = normalize(data);
  const src = isObj(values) ? values : {};
  const idx = base.goals.findIndex((g) => g.id === goalId);
  if (idx < 0) return base;
  const old = base.goals[idx];
  const name = text(src.name);
  const target = Number(src.target);
  const cells = CELL_SIZES.includes(src.cells) ? src.cells : old.cells;
  const goal = {
    ...old,
    name: name || old.name,
    target: Number.isFinite(target) && target > 0 ? round2(target) : old.target,
    cells,
    emoji: EMOJIS.includes(src.emoji) ? src.emoji : old.emoji,
    // Links in cells that no longer exist become plain deposits; the money stays.
    deposits: old.deposits.map((d) => (d.cell >= cells ? { ...d, cell: -1 } : { ...d })),
  };
  const goals = base.goals.map((g, i) => (i === idx ? goal : g));
  return { goals };
}

export function deleteGoal(data, goalId) {
  const base = normalize(data);
  return { goals: base.goals.filter((g) => g.id !== goalId) };
}

export function addDeposit(data, goalId, values) {
  const base = normalize(data);
  const src = isObj(values) ? values : {};
  const amount = Number(src.amount);
  const idx = base.goals.findIndex((g) => g.id === goalId);
  if (idx < 0 || !Number.isFinite(amount) || amount === 0) return base;
  const goal = base.goals[idx];
  const iso = isIso(src.iso) ? src.iso : isIso(goal.created) ? goal.created : todayIso();
  const deposit = { id: uid(), iso, amount: round2(amount), note: text(src.note), cell: -1 };
  const goals = base.goals.map((g, i) => (i === idx ? { ...g, deposits: [...g.deposits, deposit] } : g));
  return { goals };
}

export function deleteDeposit(data, goalId, depositId) {
  const base = normalize(data);
  const idx = base.goals.findIndex((g) => g.id === goalId);
  if (idx < 0) return base;
  const goals = base.goals.map((g, i) => (i === idx ? { ...g, deposits: g.deposits.filter((d) => d.id !== depositId) } : g));
  return { goals };
}

export function toggleCell(data, goalId, index, today) {
  const base = normalize(data);
  const idx = base.goals.findIndex((g) => g.id === goalId);
  if (idx < 0) return base;
  const goal = base.goals[idx];
  if (!goal.cells || !Number.isInteger(index) || index < 0 || index >= goal.cells) return base;
  const filled = goal.deposits.find((d) => d.cell === index);
  let deposits;
  if (filled) {
    deposits = goal.deposits.filter((d) => d.cell !== index);
  } else {
    const deposit = {
      id: uid(),
      iso: isIso(today) ? today : isIso(goal.created) ? goal.created : todayIso(),
      amount: cellValue(goal),
      note: `ช่อง ${index + 1}`,
      cell: index,
    };
    deposits = [...goal.deposits.filter((d) => d.cell !== index), deposit];
  }
  const goals = base.goals.map((g, i) => (i === idx ? { ...g, deposits } : g));
  return { goals };
}

export function onDate(data, iso) {
  const rows = [];
  for (const goal of normalize(data).goals) {
    for (const d of goal.deposits) {
      if (d.iso !== iso) continue;
      rows.push({ text: (d.amount < 0 ? "ถอน " : "ออม ") + goal.name + " " + money(Math.abs(d.amount)) + " บาท", done: true });
    }
  }
  return rows;
}

// ---------- UI ----------

export const feature = {
  id: "savings",
  title: "ตารางออมเงิน",
  group: "note",
  icon: "./planner/art/savings.webp",
  emoji: "🐷",
  empty,
  normalize,
  onDate,
  quick: [
    {
      label: "หยอดกระปุก",
      run(ctx) {
        const data = normalize(ctx.store.get("savings"));
        if (!data.goals.length) {
          ctx.toast("ยังไม่มีเป้าหมายออมเงิน");
          ctx.navigate("#/f/savings");
          return;
        }
        ctx
          .sheet({
            title: "หยอดกระปุก",
            submitLabel: "ออม",
            fields: [
              {
                name: "goalId",
                label: "เป้าหมาย",
                type: "select",
                required: true,
                value: data.goals[0].id,
                options: data.goals.map((g) => ({ value: g.id, label: g.name })),
              },
              { name: "amount", label: "จำนวนเงิน (บาท)", type: "money", required: true },
            ],
          })
          .then((values) => {
            if (!values || values.__danger) return;
            const next = addDeposit(data, values.goalId, { amount: values.amount, iso: ctx.today(), note: "" });
            ctx.store.set("savings", next);
            ctx.toast("ออมแล้ว");
          });
      },
    },
  ],
  mount(el, ctx) {
    const root = h("div", { class: "pf-savings" });
    el.appendChild(root);
    let showAll = {};
    let dead = false;

    const read = () => normalize(ctx.store.get("savings"));
    const write = (next) => {
      ctx.store.set("savings", next);
      render();
    };

    function render() {
      if (dead) return;
      const scroll = document.scrollingElement;
      const top = scroll ? scroll.scrollTop : 0;
      const parent = el.parentElement;
      const parentTop = parent ? parent.scrollTop : 0;

      clear(root);
      const data = read();
      root.appendChild(h("div", { class: "pf-head" }, h("button", { class: "p-btn primary", type: "button", onclick: () => openGoalSheet(null) }, "+ เป้าหมาย")));

      if (!data.goals.length) {
        root.appendChild(
          h(
            "div",
            { class: "p-empty" },
            ctx.art("empty-pets", "🐷", ""),
            h("p", { class: "pf-hint" }, "ยังไม่มีเป้าหมายออมเงิน ตั้งเป้าหมายแรกกันเลย"),
            h("button", { class: "p-btn primary", type: "button", onclick: () => openGoalSheet(null) }, "+ เพิ่มเป้าหมาย"),
          ),
        );
      } else {
        const list = h("div", { class: "pf-goals" });
        for (const goal of data.goals) list.appendChild(goalCard(goal));
        root.appendChild(list);
      }

      if (scroll) scroll.scrollTop = top;
      if (parent) parent.scrollTop = parentTop;
    }

    function goalCard(goal) {
      const spent = saved(goal);
      const percent = progress(goal);
      const card = h("article", { class: "p-card pf-goal", dataset: { id: goal.id } });

      const titleRow = h(
        "div",
        { class: "p-row pf-goal-head" },
        h("span", { class: "pf-emoji", "aria-hidden": "true" }, goal.emoji),
        h("button", { class: "p-grow pf-goal-title", type: "button", onclick: () => openGoalSheet(goal) }, goal.name),
      );
      card.appendChild(titleRow);
      card.appendChild(
        h(
          "p",
          { class: "pf-amount p-money" },
          "ออมแล้ว " + money(spent) + " / " + money(goal.target) + " บาท",
        ),
      );
      card.appendChild(h("div", { class: "p-progress" }, h("i", { style: `width:${percent}%` })));

      if (goal.cells > 0) card.appendChild(grid(goal));

      card.appendChild(
        h(
          "div",
          { class: "p-row pf-actions" },
          h("button", { class: "p-btn primary p-grow", type: "button", onclick: () => openDepositSheet(goal, false) }, "+ ฝาก"),
          h("button", { class: "p-btn p-grow", type: "button", onclick: () => openDepositSheet(goal, true) }, "− ถอน"),
        ),
      );

      card.appendChild(history(goal));
      return card;
    }

    function grid(goal) {
      const wrap = h("div", { class: "pf-grid", role: "group", "aria-label": `ตารางออม ${goal.cells} ช่อง` });
      const filled = new Map();
      for (const d of goal.deposits) if (d.cell >= 0) filled.set(d.cell, d);
      for (let i = 0; i < goal.cells; i++) {
        const isOn = filled.has(i);
        const btn = h(
          "button",
          {
            class: "pf-cell" + (isOn ? " on" : ""),
            type: "button",
            "aria-pressed": isOn ? "true" : "false",
            "aria-label": `ช่อง ${i + 1} ${money(cellValue(goal))} บาท`,
            onclick: () => {
              if (isOn) {
                ctx.confirm("ยกเลิกช่องนี้?").then((ok) => {
                  if (ok) write(toggleCell(read(), goal.id, i, ctx.today()));
                });
              } else {
                write(toggleCell(read(), goal.id, i, ctx.today()));
              }
            },
          },
          h("span", { class: "pf-cell-amount p-money" }, shortAmount(cellValue(goal))),
        );
        if (isOn) btn.appendChild(h("span", { class: "pf-cell-tick", "aria-hidden": "true" }, "✓"));
        wrap.appendChild(btn);
      }
      return wrap;
    }

    function history(goal) {
      const list = h("ul", { class: "p-list pf-history" });
      const rows = [...goal.deposits].reverse();
      const all = Boolean(showAll[goal.id]);
      const shown = all ? rows : rows.slice(0, MAX_HISTORY);
      if (!rows.length) {
        list.appendChild(h("li", { class: "p-sub pf-none" }, "ยังไม่มีรายการ"));
      }
      for (const d of shown) {
        list.appendChild(
          h(
            "li",
            { class: "p-row pf-dep" + (d.amount < 0 ? " out" : "") },
            h(
              "button",
              {
                class: "pf-dep-btn",
                type: "button",
                onclick: () => {
                  ctx.confirm("ลบรายการนี้?").then((ok) => {
                    if (ok) write(deleteDeposit(read(), goal.id, d.id));
                  });
                },
              },
              h("span", { class: "pf-dep-amount p-money" }, (d.amount < 0 ? "−" : "+") + money(Math.abs(d.amount))),
              h("span", { class: "pf-dep-meta" }, d.note ? d.note : thaiDate(d.iso)),
            ),
          ),
        );
      }
      if (rows.length > MAX_HISTORY && !all) {
        list.appendChild(
          h(
            "li",
            {},
            h(
              "button",
              {
                class: "p-btn small ghost",
                type: "button",
                onclick: () => {
                  showAll[goal.id] = true;
                  render();
                },
              },
              "ดูทั้งหมด",
            ),
          ),
        );
      }
      return list;
    }

    function openGoalSheet(goal) {
      const editing = Boolean(goal);
      ctx
        .sheet({
          title: editing ? "แก้ไขเป้าหมาย" : "เป้าหมายออมเงิน",
          submitLabel: "บันทึก",
          danger: editing ? { label: "ลบ" } : undefined,
          fields: [
            { name: "name", label: "ชื่อเป้าหมาย", type: "text", required: true, value: editing ? goal.name : "", placeholder: "เช่น เงินเที่ยวทะเล" },
            { name: "target", label: "เป้าหมายเงิน (บาท)", type: "money", required: true, value: editing ? String(goal.target) : "" },
            {
              name: "cells",
              label: "ตารางออม",
              type: "select",
              value: String(editing ? goal.cells : 0),
              options: [
                { value: "0", label: "ไม่ใช้ตาราง" },
                ...CELL_SIZES.filter((n) => n > 0).map((n) => ({ value: String(n), label: `${n} ช่อง` })),
              ],
            },
            {
              name: "emoji",
              label: "ไอคอน",
              type: "select",
              value: editing ? goal.emoji : EMOJIS[0],
              options: EMOJIS.map((e) => ({ value: e, label: e })),
            },
          ],
        })
        .then((values) => {
          if (!values) return;
          if (values.__danger) {
            if (!editing) return;
            ctx.confirm("ลบเป้าหมายนี้?").then((ok) => {
              if (!ok) return;
              write(deleteGoal(read(), goal.id));
              ctx.toast("ลบแล้ว");
            });
            return;
          }
          const payload = {
            name: values.name,
            target: Number(values.target),
            cells: Number(values.cells),
            emoji: values.emoji,
          };
          if (editing) write(editGoal(read(), goal.id, payload));
          else write(addGoal(read(), payload, ctx.today()));
        });
    }

    function openDepositSheet(goal, withdraw) {
      ctx
        .sheet({
          title: withdraw ? "ถอนเงิน" : "ฝากเงิน",
          submitLabel: withdraw ? "ถอน" : "ฝาก",
          fields: [
            { name: "amount", label: "จำนวนเงิน (บาท)", type: "money", required: true },
            { name: "iso", label: "วันที่", type: "date", value: ctx.today() },
            { name: "note", label: "บันทึก (ไม่บังคับ)", type: "text", value: withdraw ? "ถอน" : "" },
          ],
        })
        .then((values) => {
          if (!values || values.__danger) return;
          const amount = withdraw ? -Math.abs(Number(values.amount)) : Number(values.amount);
          write(addDeposit(read(), goal.id, { amount, iso: values.iso, note: values.note }));
          ctx.toast(withdraw ? "ถอนแล้ว" : "ออมแล้ว");
        });
    }

    const off = ctx.subscribe((section) => {
      if (section && section !== "savings") return;
      render();
    });
    render();

    return () => {
      dead = true;
      off();
      clear(root);
      if (root.parentNode) root.parentNode.removeChild(root);
    };
  },
};

export default feature;
