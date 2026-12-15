// planner/features/notes.js — quick notes: colors, pin, search, full-screen editor. Model pure; UI via ctx.confirm.
import { h } from "../dom.js";
import { thaiDate, isoOf, uid, TH_MONTHS_SHORT } from "../util.js";
import { STICKERS } from "./diary-const.js";

export const NOTE_COLORS = [
  { value: "#ffffff", label: "ขาว" },
  { value: "#fff1c9", label: "เหลือง" },
  { value: "#fde4e7", label: "ชมพู" },
  { value: "#e4f2cf", label: "เขียว" },
  { value: "#e1f0fa", label: "ฟ้า" },
  { value: "#ffe1c7", label: "ส้มพีช" },
  { value: "#ffd6d6", label: "แดงอ่อน" },
  { value: "#f7dcf0", label: "ชมพูม่วง" },
  { value: "#e6dcf7", label: "ลาเวนเดอร์" },
  { value: "#d6e4fb", label: "ฟ้าคราม" },
  { value: "#d3eef2", label: "ฟ้าน้ำทะเล" },
  { value: "#d6f3e6", label: "มินต์" },
  { value: "#f3f7c6", label: "เหลืองมะนาว" },
  { value: "#efe6da", label: "น้ำตาลอ่อน" },
];
// Note icons are the felt sticker names; "" = no icon.
export const NOTE_ICONS = STICKERS.map((s) => s.name);
const DEFAULT_COLOR = "#fff1c9";
const MAX_TITLE = 120;
const colorOk = (c) => NOTE_COLORS.some((x) => x.value === c);
const iconOk = (name) => typeof name === "string" && NOTE_ICONS.includes(name);

function stickerEmoji(name) {
  const st = STICKERS.find((s) => s.name === name);
  return st ? st.emoji : "💗";
}
// Felt sticker art via ctx.art; an emoji span when ctx.art is missing (node tests without the shell).
function iconArt(ctx, name, cls) {
  const emoji = stickerEmoji(name);
  if (ctx && typeof ctx.art === "function") return ctx.art("st-" + name, emoji, cls);
  return h("span", { class: cls + " p-emoji", "aria-hidden": "true" }, emoji);
}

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
      title: typeof item.title === "string" ? item.title.slice(0, MAX_TITLE) : "",
      color: colorOk(item.color) ? item.color : DEFAULT_COLOR,
      icon: iconOk(item.icon) ? item.icon : "",
      pinned: item.pinned === true,
      created: Number.isFinite(item.created) ? item.created : now,
      updated: Number.isFinite(item.updated) ? item.updated : now,
    });
  }
  return out;
}

// Blank title and text -> unchanged copy (an icon alone is still blank). New note is unpinned.
export function addNote(data, { title, text, color, icon } = {}, now = Date.now()) {
  const base = normalize(data);
  const head = String(title ?? "").trim().slice(0, MAX_TITLE);
  const body = String(text ?? "").trim();
  if (head === "" && body === "") return base;
  base.notes.push({
    id: uid(),
    text: body,
    title: head,
    color: colorOk(color) ? color : DEFAULT_COLOR,
    icon: iconOk(icon) ? icon : "",
    pinned: false,
    created: now,
    updated: now,
  });
  return base;
}

// patch: { title?, text?, color?, icon?, pinned? }. Blank text keeps the old one unless a title is set; sets updated.
export function editNote(data, id, patch = {}, now = Date.now()) {
  const base = normalize(data);
  const note = base.notes.find((n) => n.id === id);
  if (!note) return base;
  if (patch && typeof patch.title === "string") note.title = patch.title.trim().slice(0, MAX_TITLE);
  if (patch && typeof patch.text === "string") {
    const body = patch.text.trim();
    if (body !== "" || note.title !== "") note.text = body;
  }
  if (patch && colorOk(patch.color)) note.color = patch.color;
  if (patch && (patch.icon === "" || iconOk(patch.icon))) note.icon = patch.icon;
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

// Case-insensitive title or text search; blank query -> every note (source order).
export function search(data, query) {
  const base = normalize(data);
  const q = String(query ?? "").trim().toLowerCase();
  if (q === "") return base.notes;
  return base.notes.filter((n) => n.title.toLowerCase().includes(q) || n.text.toLowerCase().includes(q));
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

// Heading: trimmed title cut to 60 + "…", else the first line of the text.
export function noteHeading(note) {
  const title = note && typeof note.title === "string" ? note.title.trim() : "";
  if (title !== "") return title.length > 60 ? title.slice(0, 60) + "…" : title;
  return firstLine(note && note.text);
}

export function onDate(data, iso) {
  return normalize(data)
    .notes.filter((n) => isoOf(new Date(n.created)) === iso)
    .map((n) => ({ text: "โน้ต: " + noteHeading(n), done: false }));
}

function pad2(n) {
  return String(n).padStart(2, "0");
}
function stamp(ms) {
  const d = new Date(ms);
  return `${thaiDate(isoOf(d))} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
// "16 ธ.ค. 2569 00:14 น." — day, short Thai month, full Buddhist year, 24h time.
export function editorStamp(ms) {
  const d = new Date(ms);
  return `${d.getDate()} ${TH_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear() + 543} ${pad2(d.getHours())}:${pad2(d.getMinutes())} น.`;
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
    let closeEditor = null;
    const read = () => feature.normalize(ctx.store.get("notes"));
    const chrome = (opts) => {
      if (typeof ctx.setChrome === "function") ctx.setChrome(opts);
    };

    const root = h("div", { class: "pf-notes" });
    const host = h("div", { class: "pf-notes-editor" });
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
    el.append(root, host);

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
      const hasTitle = note.title.trim() !== "";
      const more = (hasTitle ? lines.slice(0, 6) : lines.slice(1, 7)).join("\n");
      return h(
        "div",
        { class: "pf-notes-card", style: `background:${note.color}` },
        h(
          "button",
          { class: "pf-notes-open", type: "button", onclick: () => openEdit(note) },
          note.pinned ? h("span", { class: "pf-notes-pin", "aria-hidden": "true" }, "📌") : null,
          h(
            "span",
            { class: "pf-notes-line" },
            note.icon ? iconArt(ctx, note.icon, "pf-notes-icon") : null,
            noteHeading(note),
          ),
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

    function openAdd() {
      openEditor(null);
    }

    function openEdit(note) {
      openEditor(note);
    }

    // Full-screen editor page (classes pf-ne-). Leaves save; a blank or icon-only new note is dropped.
    function openEditor(note) {
      if (closeEditor) closeEditor();
      const isNew = !note;
      const original = isNew
        ? null
        : { id: note.id, title: note.title, text: note.text, color: note.color, icon: note.icon || "" };
      let color = isNew ? DEFAULT_COLOR : note.color;
      let icon = isNew ? "" : note.icon || "";
      let openPanel = null;
      let panelEl = null;
      let headIconEl = null;
      let swatches = [];
      let iconCells = [];
      let closed = false;
      let editorEl = null;

      const colorBtn = h("button", {
        class: "pf-ne-colorbtn",
        type: "button",
        "aria-label": "เปลี่ยนสี",
        onclick: () => togglePanel("color"),
      });
      const iconBtn = h("button", {
        class: "pf-ne-iconbtn",
        type: "button",
        "aria-label": "เลือกไอคอน",
        onclick: () => togglePanel("icon"),
      });
      const backBtn = h("button", { class: "pf-ne-back", type: "button", "aria-label": "กลับ", onclick: () => close(true) }, "←");
      const delBtn = isNew
        ? null
        : h("button", { class: "pf-ne-del", type: "button", "aria-label": "ลบโน้ต", onclick: () => onDelete() }, "🗑");
      const top = h(
        "div",
        { class: "pf-ne-top" },
        backBtn,
        h("span", { class: "p-grow" }),
        colorBtn,
        iconBtn,
        delBtn,
      );
      const titleEl = h("input", {
        class: "pf-ne-title",
        type: "text",
        maxlength: String(MAX_TITLE),
        placeholder: "หัวข้อ...",
        "aria-label": "หัวข้อ",
        value: isNew ? "" : note.title,
      });
      const head = h("div", { class: "pf-ne-head" }, titleEl);
      const dateEl = h("div", { class: "pf-ne-date" }, editorStamp(isNew ? Date.now() : note.updated));
      const bodyEl = h("textarea", {
        class: "pf-ne-body",
        placeholder: "เริ่มพิมพ์ข้อความ...",
        "aria-label": "ข้อความ",
        value: isNew ? "" : note.text,
      });
      const card = h("div", { class: "pf-ne-card", style: `background:${color}` }, bodyEl);

      function fillColorBtn() {
        colorBtn.replaceChildren(h("span", { class: "pf-ne-colordot", style: `background:${color}` }));
      }
      function fillIconBtn() {
        iconBtn.replaceChildren(
          icon === ""
            ? h("span", { class: "pf-ne-iconnone", "aria-hidden": "true" }, "🙂")
            : iconArt(ctx, icon, "pf-ne-iconimg"),
        );
      }
      function paintHeadIcon() {
        if (headIconEl) {
          headIconEl.remove();
          headIconEl = null;
        }
        if (icon !== "") {
          headIconEl = iconArt(ctx, icon, "pf-ne-headicon");
          head.insertBefore(headIconEl, titleEl);
        }
      }
      function setColor(value) {
        color = value;
        fillColorBtn();
        card.style.background = color;
        for (const s of swatches) {
          s.btn.classList.toggle("on", s.value === color);
          s.btn.setAttribute("aria-pressed", s.value === color ? "true" : "false");
        }
      }
      function setIcon(value) {
        icon = value;
        fillIconBtn();
        paintHeadIcon();
        for (const c of iconCells) {
          c.btn.classList.toggle("on", c.value === icon);
          c.btn.setAttribute("aria-pressed", c.value === icon ? "true" : "false");
        }
      }
      function buildColorPanel() {
        swatches = NOTE_COLORS.map((c) => ({
          value: c.value,
          btn: h("button", {
            class: "pf-ne-swatch" + (c.value === color ? " on" : ""),
            type: "button",
            style: `background:${c.value}`,
            "aria-label": c.label,
            "aria-pressed": c.value === color ? "true" : "false",
            onclick: () => setColor(c.value),
          }),
        }));
        return h(
          "div",
          { class: "pf-ne-panel" },
          h("div", { class: "pf-ne-panel-title" }, "สีโน้ต"),
          h("div", { class: "pf-ne-swatches" }, swatches.map((s) => s.btn)),
        );
      }
      function buildIconPanel() {
        iconCells = [
          {
            value: "",
            btn: h(
              "button",
              {
                class: "pf-ne-icon-cell" + (icon === "" ? " on" : ""),
                type: "button",
                "aria-pressed": icon === "" ? "true" : "false",
                onclick: () => setIcon(""),
              },
              "ไม่มี",
            ),
          },
        ].concat(
          NOTE_ICONS.map((name) => ({
            value: name,
            btn: h(
              "button",
              {
                class: "pf-ne-icon-cell" + (name === icon ? " on" : ""),
                type: "button",
                "aria-label": name,
                "aria-pressed": name === icon ? "true" : "false",
                onclick: () => setIcon(name),
              },
              iconArt(ctx, name, "pf-ne-cellicon"),
            ),
          })),
        );
        return h(
          "div",
          { class: "pf-ne-panel" },
          h("div", { class: "pf-ne-panel-title" }, "ไอคอน"),
          h("div", { class: "pf-ne-icons" }, iconCells.map((c) => c.btn)),
        );
      }
      function closePanel() {
        if (panelEl) panelEl.remove();
        panelEl = null;
        openPanel = null;
        swatches = [];
        iconCells = [];
      }
      function togglePanel(kind) {
        const same = openPanel === kind;
        closePanel();
        if (same) return;
        openPanel = kind;
        panelEl = kind === "color" ? buildColorPanel() : buildIconPanel();
        editorEl.insertBefore(panelEl, card);
      }

      fillColorBtn();
      fillIconBtn();
      paintHeadIcon();
      editorEl = h(
        "div",
        {
          class: "pf-ne",
          role: "dialog",
          "aria-modal": "true",
          "aria-label": "โน้ต",
          onkeydown: (e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close(true);
            }
          },
        },
        top,
        head,
        dateEl,
        card,
      );

      function saveDraft() {
        const titleVal = titleEl.value;
        const textVal = bodyEl.value;
        const nextTitle = titleVal.trim().slice(0, MAX_TITLE);
        const nextText = textVal.trim();
        if (isNew) {
          if (nextTitle === "" && nextText === "") return;
          save(addNote(read(), { title: titleVal, text: textVal, color, icon }, Date.now()));
        } else {
          if (nextTitle === original.title && nextText === original.text && color === original.color && icon === original.icon) return;
          save(editNote(read(), original.id, { title: titleVal, text: textVal, color, icon }, Date.now()));
        }
        if (typeof ctx.toast === "function") ctx.toast("บันทึกแล้ว");
      }

      function close(saveFirst) {
        if (closed) return;
        closed = true;
        if (saveFirst) saveDraft();
        editorEl.remove();
        closeEditor = null;
        chrome({});
        if (alive) {
          root.hidden = false;
          data = read();
          paint();
        }
      }

      async function onDelete() {
        if (closed || isNew) return;
        if (!(await ctx.confirm("ลบโน้ตนี้?"))) return;
        if (closed) return;
        save(deleteNote(read(), original.id));
        close(false);
      }

      closeEditor = () => close(true);
      root.hidden = true;
      host.append(editorEl);
      chrome({ header: false, tabbar: false });
      if (isNew) {
        try {
          bodyEl.focus();
        } catch {
          /* ignore */
        }
      }
    }

    paint();
    return () => {
      if (closeEditor) closeEditor();
      alive = false;
      unsub();
    };
  },
};
