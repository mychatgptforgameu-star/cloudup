// planner/features/bills.js — monthly bills (model + UI). Model is pure; tests import it in node.
import { h, clear } from "../dom.js";
import { uid, monthKey, addMonths, dayInMonth, thaiDate, thaiMonth, money, todayIso, clamp } from "../util.js";

// Stored `cat` is the name; the emoji is shown next to it.
export const CATS = Object.freeze([
  Object.freeze({ name: "บ้าน", emoji: "🏠" }),
  Object.freeze({ name: "น้ำไฟ", emoji: "💡" }),
  Object.freeze({ name: "เน็ต/มือถือ", emoji: "📶" }),
  Object.freeze({ name: "ผ่อน", emoji: "🚗" }),
  Object.freeze({ name: "ประกัน", emoji: "🛡️" }),
  Object.freeze({ name: "บัตรเครดิต", emoji: "💳" }),
  Object.freeze({ name: "อื่นๆ", emoji: "🧾" }),
]);
const CAT_NAMES = CATS.map((c) => c.name);
const OTHER = CAT_NAMES[CAT_NAMES.length - 1];

export function catEmoji(cat) {
  const hit = CATS.find((c) => c.name === cat);
  return hit ? hit.emoji : "🧾";
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}
// Number or NaN: null/undefined/"" count as missing.
function toAmount(value) {
  if (value === null || value === undefined || value === "") return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? round2(n) : NaN;
}
function toDay(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? clamp(n, 1, 31) : 1;
}

export function empty() {
  return { bills: [], paid: {} };
}

function normalizePaid(raw) {
  const paid = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return paid;
  for (const [month, marks] of Object.entries(raw)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) continue;
    if (!marks || typeof marks !== "object" || Array.isArray(marks)) continue;
    const kept = {};
    for (const [billId, iso] of Object.entries(marks)) {
      if (!billId || typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
      kept[billId] = iso;
    }
    if (Object.keys(kept).length) paid[month] = kept;
  }
  return paid;
}

// Never throws. Bad items are dropped; recoverable fields are filled with defaults.
export function normalize(raw) {
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty();
    const bills = [];
    for (const item of Array.isArray(raw.bills) ? raw.bills : []) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.id !== "string" || !item.id) continue;
      if (typeof item.name !== "string") continue;
      if (typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount < 0) continue;
      bills.push({
        id: item.id,
        name: item.name.trim(),
        amount: round2(item.amount),
        day: toDay(item.day),
        cat: CAT_NAMES.includes(item.cat) ? item.cat : OTHER,
        active: typeof item.active === "boolean" ? item.active : true,
      });
    }
    return { bills, paid: normalizePaid(raw.paid) };
  } catch {
    return empty();
  }
}

export function addBill(data, input = {}) {
  const base = normalize(data);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const amount = toAmount(input.amount);
  if (!name || Number.isNaN(amount) || amount < 0) return data;
  const bill = { id: uid(), name, amount, day: toDay(input.day), cat: CAT_NAMES.includes(input.cat) ? input.cat : OTHER, active: true };
  return { bills: [...base.bills, bill], paid: base.paid };
}

export function editBill(data, id, patch = {}) {
  const base = normalize(data);
  const at = base.bills.findIndex((b) => b.id === id);
  if (at < 0) return data;
  const old = base.bills[at];
  const next = { ...old };
  if (patch.name !== undefined) {
    const name = typeof patch.name === "string" ? patch.name.trim() : "";
    if (!name) return data;
    next.name = name;
  }
  if (patch.amount !== undefined) {
    const amount = toAmount(patch.amount);
    if (Number.isNaN(amount) || amount < 0) return data;
    next.amount = amount;
  }
  if (patch.day !== undefined) next.day = toDay(patch.day);
  if (patch.cat !== undefined) next.cat = CAT_NAMES.includes(patch.cat) ? patch.cat : OTHER;
  if (typeof patch.active === "boolean") next.active = patch.active;
  const bills = base.bills.slice();
  bills[at] = next;
  return { bills, paid: base.paid };
}

export function deleteBill(data, id) {
  const base = normalize(data);
  const bills = base.bills.filter((b) => b.id !== id);
  if (bills.length === base.bills.length) return data;
  const paid = {};
  for (const [month, marks] of Object.entries(base.paid)) {
    const kept = { ...marks };
    delete kept[id];
    if (Object.keys(kept).length) paid[month] = kept;
  }
  return { bills, paid };
}

export function togglePaid(data, id, key, today = todayIso()) {
  const base = normalize(data);
  if (!base.bills.some((b) => b.id === id)) return data;
  const marks = { ...(base.paid[key] || {}) };
  if (marks[id]) delete marks[id];
  else marks[id] = today;
  const paid = { ...base.paid };
  if (Object.keys(marks).length) paid[key] = marks;
  else delete paid[key];
  return { bills: base.bills, paid };
}

export function monthView(data, key, today = todayIso()) {
  const base = normalize(data);
  const marks = base.paid[key] || {};
  const rows = base.bills
    .filter((b) => b.active)
    .map((bill) => {
      const due = dayInMonth(key, bill.day);
      const paidOn = marks[bill.id] || "";
      return { bill, due, paidOn, overdue: !paidOn && due < today };
    })
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.bill.name < b.bill.name ? -1 : a.bill.name > b.bill.name ? 1 : 0));
  const total = round2(rows.reduce((sum, r) => sum + r.bill.amount, 0));
  const paid = round2(rows.reduce((sum, r) => sum + (r.paidOn ? r.bill.amount : 0), 0));
  return { rows, total, paid, left: round2(total - paid) };
}

export function onDate(data, iso) {
  const base = normalize(data);
  const key = monthKey(iso);
  const marks = base.paid[key] || {};
  const items = [];
  for (const bill of base.bills) {
    if (!bill.active || dayInMonth(key, bill.day) !== iso) continue;
    items.push({ text: `${bill.name} ${money(bill.amount)} บาท`, done: Boolean(marks[bill.id]) });
  }
  return items;
}

// ---------- UI ----------

function sheetFields(bill) {
  return [
    { name: "name", label: "ชื่อบิล", type: "text", value: bill ? bill.name : "", required: true, placeholder: "เช่น ค่าไฟ" },
    { name: "amount", label: "จำนวนเงิน (บาท)", type: "money", value: bill ? bill.amount : null, required: true },
    { name: "day", label: "วันครบกำหนด (1-31)", type: "number", value: bill ? bill.day : 1, required: true, min: 1, max: 31, step: 1 },
    { name: "cat", label: "หมวด", type: "select", value: bill ? bill.cat : OTHER, options: CATS.map((c) => ({ value: c.name, label: `${c.emoji} ${c.name}` })) },
  ];
}

function saveBills(ctx, next) {
  ctx.store.set(feature.id, next);
}

export function openBillSheet(ctx, bill, afterSave) {
  const result = ctx.sheet({
    title: bill ? "แก้ไขบิล" : "เพิ่มบิล",
    fields: sheetFields(bill),
    submitLabel: "บันทึก",
    danger: bill ? { label: "ลบ" } : undefined,
  });
  return Promise.resolve(result).then(async (values) => {
    if (!values) return;
    const data = normalize(ctx.store.get(feature.id));
    if (values.__danger) {
      const ok = await ctx.confirm(`ลบบิล "${bill.name}" ใช่ไหม`);
      if (ok) {
        saveBills(ctx, deleteBill(data, bill.id));
        ctx.toast("ลบแล้ว");
      }
      return;
    }
    const next = bill
      ? editBill(data, bill.id, values)
      : addBill(data, { name: values.name, amount: values.amount, day: values.day, cat: values.cat });
    saveBills(ctx, next);
    ctx.toast(bill ? "แก้ไขบิลแล้ว" : "เพิ่มบิลแล้ว");
    if (afterSave) afterSave();
  });
}

export const feature = {
  id: "bills",
  title: "บิลค่าใช้จ่ายรายเดือน",
  group: "plan",
  icon: "./planner/art/bills.webp",
  emoji: "🧾",
  empty,
  normalize,
  onDate,
  quick: [{ label: "เพิ่มบิล", run: (ctx) => openBillSheet(ctx, null) }],

  mount(el, ctx) {
    let key = monthKey(ctx.today());

    function render() {
      const parent = el.parentElement;
      const scroll = parent ? parent.scrollTop : 0;
      const own = el.scrollTop;
      clear(el);
      renderMonth(normalize(ctx.store.get(feature.id)));
      el.scrollTop = own;
      if (parent) parent.scrollTop = scroll;
    }

    function renderMonth(data) {
      const head = h(
        "div",
        { class: "pf-month p-row" },
        h("button", { class: "p-icon-btn", type: "button", "aria-label": "เดือนก่อน", onclick: () => shift(-1) }, "‹"),
        h("strong", { class: "p-grow pf-month-name" }, thaiMonth(key)),
        h("button", { class: "p-icon-btn", type: "button", "aria-label": "เดือนถัดไป", onclick: () => shift(1) }, "›"),
      );
      el.appendChild(head);

      if (!data.bills.length) {
        el.appendChild(
          h(
            "div",
            { class: "p-empty" },
            ctx.art("empty-pets", "🧾", "pf-empty-art"),
            h("p", { class: "pf-empty-hint" }, "ยังไม่มีบิล เริ่มเพิ่มบิลแรกของเดือนได้เลย"),
            h("button", { class: "p-btn primary", type: "button", onclick: () => openBillSheet(ctx, null) }, "+ เพิ่มบิล"),
          ),
        );
        return;
      }

      const view = monthView(data, key, ctx.today());
      const percent = view.total > 0 ? Math.min(100, (view.paid / view.total) * 100) : 0;
      el.appendChild(
        h(
          "div",
          { class: "p-card pf-summary" },
          h(
            "div",
            { class: "pf-sum-row" },
            h("div", { class: "p-grow" }, h("div", { class: "p-sub" }, "รวมทั้งเดือน"), h("div", { class: "pf-num pf-num-total" }, `${money(view.total)} บาท`)),
            h("div", { class: "pf-sum-cell" }, h("div", { class: "p-sub" }, "จ่ายแล้ว"), h("div", { class: "pf-num pf-green" }, `${money(view.paid)} บาท`)),
            h("div", { class: "pf-sum-cell" }, h("div", { class: "p-sub" }, "คงเหลือ"), h("div", { class: "pf-num pf-pink" }, `${money(view.left)} บาท`)),
          ),
          h("div", { class: "p-progress pf-progress" }, h("i", { style: `width:${percent}%` })),
        ),
      );

      if (!view.rows.length) {
        el.appendChild(h("p", { class: "p-empty" }, "ไม่มีบิลที่เปิดใช้ในเดือนนี้"));
      } else {
        el.appendChild(h("ul", { class: "p-list" }, view.rows.map((row) => renderRow(data, row))));
      }

      el.appendChild(
        h("button", { class: "p-btn primary pf-add", type: "button", onclick: () => openBillSheet(ctx, null) }, "+ เพิ่มบิล"),
      );
    }

    function renderRow(data, row) {
      const dueText = row.paidOn ? `จ่ายแล้ว ${thaiDate(row.paidOn)}` : `ครบกำหนด ${thaiDate(row.due)}`;
      return h(
        "li",
        { class: `pf-bill ${row.overdue ? "pf-overdue" : ""} ${row.paidOn ? "pf-paid" : ""}` },
        h(
          "button",
          { class: "pf-bill-main", type: "button", onclick: () => openBillSheet(ctx, row.bill) },
          h("span", { class: "pf-emoji", "aria-hidden": "true" }, catEmoji(row.bill.cat)),
          h(
            "span",
            { class: "p-grow" },
            h("span", { class: `pf-name ${row.paidOn ? "p-done" : ""}` }, row.bill.name),
            h("span", { class: "p-sub pf-due" }, row.overdue ? `${dueText} · เลยกำหนด` : dueText),
          ),
          h("span", { class: "pf-amount p-money" }, `${money(row.bill.amount)} บาท`),
        ),
        h("button", {
          class: "p-check",
          type: "button",
          "aria-pressed": row.paidOn ? "true" : "false",
          "aria-label": row.paidOn ? "ยกเลิกจ่าย" : "จ่ายแล้ว",
          onclick: () => {
            saveBills(ctx, togglePaid(data, row.bill.id, key, ctx.today()));
          },
        }),
      );
    }

    function shift(n) {
      key = addMonths(key, n);
      render();
    }

    render();
    const unsub = typeof ctx.subscribe === "function" ? ctx.subscribe((section) => {
      if (!section || section === feature.id) render();
    }) : () => {};
    return () => {
      unsub();
      clear(el);
    };
  },
};
