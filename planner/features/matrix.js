// planner/features/matrix.js — Eisenhower priority matrix (4 quadrants), tasks per quadrant.
// Pure model functions first (node-testable, never mutate input), then the feature contract.
import { h, clear } from "../dom.js";
import { isIso, thaiDate, uid, clamp } from "../util.js";

export const QUADRANTS = [
  { q: 1, title: "ทำทันที", sub: "ด่วนและสำคัญ" },
  { q: 2, title: "วางแผนทำ", sub: "สำคัญแต่ไม่ด่วน" },
  { q: 3, title: "ฝากคนอื่นช่วย", sub: "ด่วนแต่ไม่สำคัญ" },
  { q: 4, title: "ตัดทิ้งได้", sub: "ไม่ด่วนไม่สำคัญ" },
];

function empty() {
  return { tasks: [] };
}

// 1..4, rounded; anything unparsable -> 1.
function cleanQ(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? clamp(n, 1, 4) : 1;
}

function copy(data) {
  return { tasks: data.tasks.map((t) => ({ ...t })) };
}

// Never throws. Drops unusable tasks (no id, duplicate id, text not a string), fills defaults.
export function normalize(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tasks)) return empty();
  const out = [];
  const ids = new Set();
  for (const item of raw.tasks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (typeof item.id !== "string" || item.id === "" || ids.has(item.id)) continue;
    if (typeof item.text !== "string") continue;
    ids.add(item.id);
    out.push({
      id: item.id,
      text: item.text,
      q: cleanQ(item.q),
      done: Boolean(item.done),
      due: isIso(item.due) ? item.due : "",
      created: isIso(item.created) ? item.created : isIso(item.due) ? item.due : "",
    });
  }
  return { tasks: out };
}

export function addTask(data, input, today) {
  const base = normalize(data);
  const src = input || {};
  const text = typeof src.text === "string" ? src.text.trim() : "";
  if (text === "") return copy(base);
  const task = {
    id: uid(),
    text,
    q: cleanQ(src.q),
    done: false,
    due: isIso(src.due) ? src.due : "",
    created: isIso(today) ? today : "",
  };
  return { tasks: [...copy(base).tasks, task] };
}

export function editTask(data, id, patch) {
  const p = patch || {};
  return {
    tasks: normalize(data).tasks.map((t) => {
      if (t.id !== id) return { ...t };
      const text = typeof p.text === "string" && p.text.trim() !== "" ? p.text.trim() : t.text;
      const q = p.q === undefined || p.q === null || p.q === "" ? t.q : cleanQ(p.q);
      const due = p.due === undefined ? t.due : isIso(p.due) ? p.due : "";
      return { ...t, text, q, due };
    }),
  };
}

export function toggleTask(data, id) {
  return { tasks: normalize(data).tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : { ...t })) };
}

export function moveTask(data, id, q) {
  const target = cleanQ(q);
  return {
    tasks: normalize(data).tasks.map((t) => (t.id === id && t.q !== target ? { ...t, q: target } : { ...t })),
  };
}

export function deleteTask(data, id) {
  return { tasks: normalize(data).tasks.filter((t) => t.id !== id) };
}

export function clearDone(data) {
  return { tasks: normalize(data).tasks.filter((t) => !t.done) };
}

export function countOpen(data, q) {
  const target = cleanQ(q);
  return normalize(data).tasks.filter((t) => t.q === target && !t.done).length;
}

// Open first, then by due ("" last), then oldest created.
function sortTasks(tasks) {
  const dueKey = (t) => (t.due === "" ? "9999-99-99" : t.due);
  const cmp = (a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const da = dueKey(a);
    const db = dueKey(b);
    if (da !== db) return da < db ? -1 : 1;
    if (a.created !== b.created) return a.created < b.created ? -1 : 1;
    return 0;
  };
  return tasks.slice().sort(cmp);
}

export function onDate(data, iso) {
  return normalize(data)
    .tasks.filter((t) => t.due === iso)
    .map((t) => ({ text: t.text, done: t.done }));
}

function openAdd(ctx, presetQ) {
  ctx
    .sheet({
      title: "เพิ่มงาน",
      fields: [
        { name: "text", label: "งาน", type: "text", required: true, placeholder: "งานที่ต้องทำ" },
        {
          name: "q",
          label: "หมวด",
          type: "select",
          value: String(presetQ),
          options: QUADRANTS.map((x) => ({ value: String(x.q), label: `${x.title} — ${x.sub}` })),
        },
        { name: "due", label: "กำหนดเสร็จ (ไม่บังคับ)", type: "date" },
      ],
      submitLabel: "บันทึก",
    })
    .then((values) => {
      if (!values) return;
      ctx.store.set("matrix", addTask(normalize(ctx.store.get("matrix")), values, ctx.today()));
      ctx.toast("เพิ่มงานแล้ว");
    });
}

function openEdit(ctx, task) {
  ctx
    .sheet({
      title: "แก้ไขงาน",
      fields: [
        { name: "text", label: "งาน", type: "text", required: true, value: task.text },
        {
          name: "q",
          label: "หมวด",
          type: "select",
          value: String(task.q),
          options: QUADRANTS.map((x) => ({ value: String(x.q), label: `${x.title} — ${x.sub}` })),
        },
        { name: "due", label: "กำหนดเสร็จ (ไม่บังคับ)", type: "date", value: task.due },
      ],
      submitLabel: "บันทึก",
      danger: { label: "ลบ" },
    })
    .then((values) => {
      if (!values) return;
      if (values.__danger) {
        ctx.confirm("ลบงานนี้ออก?").then((yes) => {
          if (!yes) return;
          ctx.store.set("matrix", deleteTask(normalize(ctx.store.get("matrix")), task.id));
          ctx.toast("ลบงานแล้ว");
        });
        return;
      }
      const patch = { text: values.text, q: values.q, due: values.due || "" };
      ctx.store.set("matrix", editTask(normalize(ctx.store.get("matrix")), task.id, patch));
      ctx.toast("บันทึกแล้ว");
    });
}

export const feature = {
  id: "matrix",
  title: "ตารางความสำคัญ",
  group: "plan",
  icon: "./planner/art/matrix.webp",
  emoji: "🎯",
  empty,
  normalize,
  onDate,
  quick: [
    {
      label: "เพิ่มงานด่วน",
      run(ctx) {
        openAdd(ctx, 1);
      },
    },
  ],
  mount(el, ctx) {
    const root = h("div", { class: "pf-matrix" });
    el.appendChild(root);

    function render() {
      const data = normalize(ctx.store.get("matrix"));
      const today = ctx.today();
      const y = typeof window !== "undefined" ? window.scrollY : 0;
      clear(root);

      function write(next) {
        ctx.store.set("matrix", next);
        render();
      }

      if (data.tasks.length === 0) {
        root.appendChild(
          h(
            "div",
            { class: "p-empty" },
            ctx.art("empty-pets", "🎯", "mx-empty-art"),
            h("p", { class: "mx-empty-hint" }, "ยังไม่มีงาน — เพิ่มงานชิ้นแรกของคุณ แล้วจัดลงช่องให้ตรงกับความสำคัญ"),
            h("button", { class: "p-btn primary", type: "button", onclick: () => openAdd(ctx, 1) }, "+ เพิ่มงาน"),
          ),
        );
      } else {
        const grid = h("div", { class: "mx-grid" });
        for (const quad of QUADRANTS) {
          const tasks = sortTasks(data.tasks.filter((t) => t.q === quad.q));
          const open = tasks.filter((t) => !t.done).length;
          const card = h(
            "section",
            { class: `p-card mx-quad mx-q${quad.q}` },
            h(
              "div",
              { class: "p-row" },
              h("h3", { class: "p-title mx-quad-title p-grow" }, quad.title),
              h("span", { class: "p-chip mx-count", "aria-label": `${open} งานค้าง` }, `${open} ค้าง`),
            ),
            h("p", { class: "p-sub mx-sub" }, quad.sub),
            tasks.length === 0
              ? h("p", { class: "p-sub mx-none" }, "—")
              : h(
                  "ul",
                  { class: "p-list mx-tasks" },
                  tasks.map((t) => {
                    const late = t.due !== "" && t.due < today && !t.done;
                    return h(
                      "li",
                      { class: "mx-task" },
                      h(
                        "div",
                        { class: "p-row" },
                        h(
                          "span",
                          { class: "mx-checkhit" },
                          h("button", {
                            class: "p-check",
                            type: "button",
                            "aria-pressed": String(t.done),
                            "aria-label": t.done ? `ทำเสร็จแล้ว: ${t.text}` : `ทำเครื่องหมายว่าเสร็จ: ${t.text}`,
                            onclick: () => write(toggleTask(data, t.id)),
                          }),
                        ),
                        h(
                          "button",
                          {
                            class: "mx-text p-grow" + (t.done ? " p-done" : ""),
                            type: "button",
                            onclick: () => openEdit(ctx, t),
                          },
                          t.text,
                        ),
                        t.due !== ""
                          ? h("span", { class: "p-chip mx-due" + (late ? " mx-late" : "") }, "ครบ " + thaiDate(t.due))
                          : null,
                      ),
                    );
                  }),
                ),
            h(
              "button",
              {
                class: "p-btn small mx-add",
                type: "button",
                "aria-label": `เพิ่มงานใน ${quad.title}`,
                onclick: () => openAdd(ctx, quad.q),
              },
              "+ เพิ่ม",
            ),
          );
          grid.appendChild(card);
        }
        root.appendChild(grid);
      }

      if (data.tasks.some((t) => t.done)) {
        root.appendChild(
          h(
            "div",
            { class: "mx-foot" },
            h(
              "button",
              {
                class: "p-btn danger",
                type: "button",
                onclick: () => {
                  ctx.confirm("ล้างงานที่ทำเสร็จแล้วทั้งหมด?").then((yes) => {
                    if (yes) {
                      write(clearDone(normalize(ctx.store.get("matrix"))));
                      ctx.toast("ล้างงานที่เสร็จแล้ว");
                    }
                  });
                },
              },
              "ล้างงานที่เสร็จแล้ว",
            ),
          ),
        );
      }

      if (typeof window !== "undefined") window.scrollTo(0, y);
    }

    render();
    const off = ctx.subscribe((section) => {
      if (section === null || section === "matrix") render();
    });
    return () => off();
  },
};
