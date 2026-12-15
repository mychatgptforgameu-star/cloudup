// planner/features/notes.js — quick notes: colors, pin, search. Model pure; UI via ctx.sheet/ctx.confirm.
import { h } from "../dom.js";
import { thaiDate, isoOf, uid } from "../util.js";

export const NOTE_COLORS = [
  { value: "#ffffff", label: "ขาว" },
  { value: "#fff1c9", label: "เหลือง" },
  { value: "#fde4e7", label: "ชมพู" },
  { value: "#e4f2cf", label: "เขียว" },
  { value: "#e1f0fa", label: "ฟ้า" },
];
const DEFAULT_COLOR = "#fff1c9";
const colorOk = (c) => NOTE_COLORS.some((x) => x.value === c);

function empty() {
  return { notes: [] };
}

// Never throws. Drops items without a string id / string text, fills defaults, keeps good ones.
export function normalize(raw) {
  const out = empty();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.notes)) return out;
  const now = Date.now();
  for (const item of raw.notes) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.id !== "string" || item.id.trim() === "") continue;
    if (typeof item.text !== "string") continue;
    out.notes.push({
      id: item.id,
      text: item.text,
      color: colorOk(item.color) ? item.color : DEFAULT_COLOR,
      pinned: item.pinned === true,
      created: Number.isFinite(item.created) ? item.created : now,
      updated: Number.isFinite(item.updated) ? item.updated : now,
    });
  }
  return out;
}

// Blank text -> unchanged copy. New note is unpinned.
export function addNote(data, { text, color } = {}, now = Date.now()) {
  const base = normalize(data);
  const body = String(text ?? "").trim();
  if (body === "") return base;
  base.notes.push({
    id: uid(),
    text: body,
    color: colorOk(color) ? color : DEFAULT_COLOR,
    pinned: false,
    created: now,
    updated: now,
  });
  return base;
}

// patch: { text?, color?, pinned? }. Blank text keeps the old one; sets updated.
export function editNote(data, id, patch = {}, now = Date.now()) {
  const base = normalize(data);
  const note = base.notes.find((n) => n.id === id);
  if (!note) return base;
  if (patch && typeof patch.text === "string" && patch.text.trim() !== "") note.text = patch.text.trim();
  if (patch && colorOk(patch.color)) note.color = patch.color;
  if (patch && typeof patch.pinned === "boolean") note.pinned = patch.pinned;
  note.updated = now;
  return base;
}

export function deleteNote(data, id) {
  const base = normalize(data);
  base.notes = base.notes.filter((n) => n.id !== id);
  return base;
}

export function togglePin(data, id) {
  const base = normalize(data);
  const note = base.notes.find((n) => n.id === id);
  if (note) note.pinned = !note.pinned;
  return base;
}

// Case-insensitive text search; blank query -> every note (source order).
export function search(data, query) {
  const base = normalize(data);
  const q = String(query ?? "").trim().toLowerCase();
  if (q === "") return base.notes;
  return base.notes.filter((n) => n.text.toLowerCase().includes(q));
}

// Pinned first, then newest edit first. New array.
export function sorted(notes) {
  const list = Array.isArray(notes) ? [...notes] : [];
  return list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updated || 0) - (a.updated || 0));
}

// First line, trimmed; over 60 chars cut to 60 + "…".
export function firstLine(text) {
  const line = String(text ?? "").split("\n")[0].trim();
  return line.length > 60 ? line.slice(0, 60) + "…" : line;
}

export function onDate(data, iso) {
  return normalize(data)
    .notes.filter((n) => isoOf(new Date(n.created)) === iso)
    .map((n) => ({ text: "โน้ต: " + firstLine(n.text), done: false }));
}

function pad2(n) {
  return String(n).padStart(2, "0");
}
function stamp(ms) {
  const d = new Date(ms);
  return `${thaiDate(isoOf(d))} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export const feature = {
  id: "notes",
  title: "โน้ตด่วน",
  group: "tab",
  icon: "./planner/art/notes.webp",
  emoji: "📝",
  empty,
  normalize,
  onDate,
  quick: [
    {
      label: "โน้ตด่วน",
      async run(ctx) {
        const values = await ctx.sheet({
          title: "โน้ตด่วน",
          fields: [{ name: "text", label: "โน้ต", type: "textarea", required: true, placeholder: "พิมพ์โน้ต…" }],
          submitLabel: "บันทึก",
        });
        if (!values || values.__danger) return;
        const next = addNote(feature.normalize(ctx.store.get("notes")), { text: values.text }, Date.now());
        ctx.store.set("notes", next);
        ctx.toast("จดแล้ว");
      },
    },
  ],
  mount(el, ctx) {
    let alive = true;
    let query = "";
    const read = () => feature.normalize(ctx.store.get("notes"));

    const root = h("div", { class: "pf-notes" });
    const searchInput = h("input", {
      class: "p-input pf-notes-search",
      type: "search",
      placeholder: "ค้นหาโน้ต",
      "aria-label": "ค้นหาโน้ต",
      oninput: (e) => {
        query = e.target.value;
        paint();
      },
    });
    const head = h(
      "div",
      { class: "pf-notes-head" },
      searchInput,
      h("button", { class: "p-btn primary pf-notes-add", type: "button", onclick: () => openAdd() }, "+ โน้ตใหม่"),
    );
    const grid = h("div", { class: "pf-notes-grid" });
    root.append(head, grid);
    el.appendChild(root);

    function scrollNow() {
      try {
        return (document.scrollingElement || document.documentElement).scrollTop;
      } catch {
        return 0;
      }
    }
    function restore(y) {
      try {
        (document.scrollingElement || document.documentElement).scrollTop = y;
      } catch {
        /* ignore */
      }
    }

    function noteCard(note) {
      const lines = note.text.split("\n");
      const more = lines.slice(1, 7).join("\n");
      return h(
        "div",
        { class: "pf-notes-card", style: `background:${note.color}` },
        h(
          "button",
          { class: "pf-notes-open", type: "button", onclick: () => openEdit(note) },
          note.pinned ? h("span", { class: "pf-notes-pin", "aria-hidden": "true" }, "📌") : null,
          h("span", { class: "pf-notes-line" }, firstLine(note.text)),
          more ? h("span", { class: "pf-notes-more" }, more) : null,
          h("span", { class: "p-sub pf-notes-time" }, "แก้ไข " + stamp(note.updated)),
        ),
        h(
          "button",
          {
            class: "pf-notes-pinbtn" + (note.pinned ? " on" : ""),
            type: "button",
            "aria-label": "ปักหมุด",
            "aria-pressed": note.pinned ? "true" : "false",
            onclick: () => save(togglePin(read(), note.id)),
          },
          "📌",
        ),
      );
    }

    function paint() {
      if (!alive) return;
      const y = scrollNow();
      grid.replaceChildren();
      if (data.notes.length === 0) {
        grid.append(emptyState());
        restore(y);
        return;
      }
      const list = sorted(search(data, query));
      if (list.length === 0) {
        grid.append(h("p", { class: "p-sub pf-notes-none" }, "ไม่พบโน้ตที่ค้นหา"));
        restore(y);
        return;
      }
      for (const note of list) grid.append(noteCard(note));
      restore(y);
    }

    function emptyState() {
      return h(
        "div",
        { class: "p-empty pf-notes-empty" },
        ctx.art("empty-pets", "📝", ""),
        h("p", {}, "ยังไม่มีโน้ต เพิ่มเลย"),
        h("button", { class: "p-btn primary pf-notes-empty-add", type: "button", onclick: () => openAdd() }, "+ เพิ่ม"),
      );
    }

    let data = read();
    const unsub = ctx.subscribe(() => {
      if (!alive) return;
      data = read();
      paint();
    });

    function save(next) {
      data = next;
      ctx.store.set("notes", next);
      paint();
    }

    async function openAdd() {
      const values = await ctx.sheet({
        title: "โน้ตใหม่",
        fields: [
          { name: "text", label: "โน้ต", type: "textarea", required: true, value: "", placeholder: "พิมพ์โน้ต…" },
          { name: "color", label: "สี", type: "color", value: DEFAULT_COLOR, options: NOTE_COLORS },
        ],
        submitLabel: "บันทึก",
      });
      if (!values || values.__danger) return;
      save(addNote(data, { text: values.text, color: values.color }, Date.now()));
    }

    async function openEdit(note) {
      const values = await ctx.sheet({
        title: "แก้ไขโน้ต",
        fields: [
          { name: "text", label: "โน้ต", type: "textarea", required: true, value: note.text },
          { name: "color", label: "สี", type: "color", value: note.color, options: NOTE_COLORS },
        ],
        submitLabel: "บันทึก",
        danger: { label: "ลบ" },
      });
      if (!values) return;
      if (values.__danger) {
        if (await ctx.confirm("ลบโน้ตนี้?")) save(deleteNote(data, note.id));
        return;
      }
      save(editNote(data, note.id, { text: values.text, color: values.color }, Date.now()));
    }

    paint();
    return () => {
      alive = false;
      unsub();
    };
  },
};
