// planner/features/diary-editor.js — the diary editor page (owner's screenshot).
// Full-screen page over the planner: top bar (back, ⋯, บันทึก), date + mood, title, body,
// media grid and the bottom tool toolbar. Pure helpers are exported for tests (node-safe).
import { h, clear } from "../dom.js";
import { uid, isIso, todayIso, TH_MONTHS_SHORT } from "../util.js";
import {
  normalize,
  newEntry,
  saveEntry,
  deleteEntry,
  allTags,
  toggleChecklistLine,
  applyListPrefix,
  lineIndexAt,
  mediaRefs,
} from "./diary.js";
import { MOODS, BGS, INK, SIZES, ALIGNS, LIST_PREFIX } from "./diary-const.js";
import { pickImages, pickSticker, pickEmoji, recordVoice, drawPad, renderMedia, releaseMedia } from "./diary-tools.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_TAG = 20;
const MAX_TAGS = 10;

// ---- pure helpers ----

// Replace text[start..end) with insert; clamped; caret after the insert.
export function insertAt(text, start, end, insert) {
  const src = String(text ?? "");
  let s = Math.round(Number(start));
  let e = Math.round(Number(end));
  if (!Number.isFinite(s)) s = 0;
  if (!Number.isFinite(e)) e = s;
  s = Math.max(0, Math.min(s, src.length));
  e = Math.max(0, Math.min(e, src.length));
  if (e < s) [s, e] = [e, s];
  const ins = String(insert ?? "");
  return { text: src.slice(0, s) + ins + src.slice(e), caret: s + ins.length };
}

function lineStartOf(text, lineIndex) {
  let start = 0;
  for (let i = 0; i < lineIndex; i++) start = text.indexOf("\n", start) + 1;
  return start;
}

// Enter on a list line: new line with the same family prefix, or drop the prefix on an empty item.
// null when the caret line has no list prefix (caller keeps the plain newline).
export function continueList(text, caret) {
  const src = String(text ?? "");
  let pos = Math.round(Number(caret));
  if (!Number.isFinite(pos) || pos < 0) pos = 0;
  if (pos > src.length) pos = src.length;
  const lineIndex = lineIndexAt(src, pos);
  const line = src.split("\n")[lineIndex] ?? "";
  let prefix = "";
  if (line.startsWith(LIST_PREFIX.bullet) || line === "•") prefix = LIST_PREFIX.bullet;
  else if (line.startsWith(LIST_PREFIX.check) || line.startsWith(LIST_PREFIX.checked) || line === "☐" || line === "☑") {
    prefix = LIST_PREFIX.check;
  }
  if (prefix === "") return null;
  const lineStart = lineStartOf(src, lineIndex);
  if (line.slice(prefix.length).trim() === "") {
    const rest = line.slice(prefix.length);
    return { text: src.slice(0, lineStart) + rest + src.slice(lineStart + line.length), caret: lineStart };
  }
  return { text: src.slice(0, pos) + "\n" + prefix + src.slice(pos), caret: pos + 1 + prefix.length };
}

// Line index when the caret sits in the first 2 characters of a "☐ "/"☑ " line; otherwise -1.
export function caretInCheckbox(text, caret) {
  const src = String(text ?? "");
  let pos = Math.round(Number(caret));
  if (!Number.isFinite(pos) || pos < 0) pos = 0;
  if (pos > src.length) pos = src.length;
  const lineIndex = lineIndexAt(src, pos);
  const line = src.split("\n")[lineIndex] ?? "";
  if (!line.startsWith(LIST_PREFIX.check) && !line.startsWith(LIST_PREFIX.checked)) return -1;
  return pos - lineStartOf(src, lineIndex) <= 2 ? lineIndex : -1;
}

// True when the two snapshots differ (JSON compare).
export function isDirty(a, b) {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

// Media-store refs to delete: all session refs when discarded; when saved, the removed originals
// and the session refs no longer in the draft. Sticker refs never count (no blob).
export function sessionRefsToDelete(originalEntry, draft, sessionRefs, saved) {
  const session = [...new Set((Array.isArray(sessionRefs) ? sessionRefs : []).filter((r) => typeof r === "string" && r !== ""))];
  if (!saved) return session;
  const keep = new Set(mediaRefs(draft));
  const dropped = mediaRefs(originalEntry).filter((ref) => !keep.has(ref));
  const unused = session.filter((ref) => !keep.has(ref));
  return [...new Set([...dropped, ...unused])];
}

// { day, month } texts for the date block ("13" + "ธ.ค., 2569"), Buddhist year.
export function dateLabel(iso) {
  const src = isIso(iso) ? iso : todayIso();
  const [y, m, d] = src.split("-").map(Number);
  return { day: String(d), month: `${TH_MONTHS_SHORT[m - 1]}, ${y + 543}` };
}

// ---- icons (inline SVG, stroke #3a3a3a, stroke-width 1.8, fill none) ----
const ICON_PATHS = {
  bg: ["M3 6h18", "M3 12h18", "M3 18h18"],
  image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4"],
  sticker: ["M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z"],
  emoji: ["M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M8.8 14a4.2 4.2 0 0 0 6.4 0"],
  style: ["M3 6h10", "M8 6v13", "M14.5 11h6.5", "M17.75 8.5v10.5"],
  list: ["M8.5 7h11.5", "M8.5 12h11.5", "M8.5 17h11.5", "M4 7h1", "M4 12h1", "M4 17h1"],
  tag: ["M20.5 13.5L13 21 3.5 11.5V4h7.5z", "M8 8.2h.01"],
  mic: ["M12 3.5a3 3 0 0 1 3 3v4.5a3 3 0 0 1-6 0V6.5a3 3 0 0 1 3-3z", "M6 10.5a6 6 0 0 0 12 0", "M12 16.8v3.7"],
  pen: ["M4 20l3.6-.9 10-10-2.7-2.7-10 10z", "M13.9 7.4l2.7 2.7"],
};

function icon(kind) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "#3a3a3a");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (kind === "image") {
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", "9");
    dot.setAttribute("cy", "9");
    dot.setAttribute("r", "1.4");
    svg.appendChild(dot);
  }
  for (const d of ICON_PATHS[kind] || []) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

const TOOLS = [
  { key: "bg", label: "พื้นหลัง" },
  { key: "image", label: "รูปภาพ" },
  { key: "sticker", label: "สติกเกอร์" },
  { key: "emoji", label: "อีโมจิ" },
  { key: "style", label: "ตัวอักษร" },
  { key: "list", label: "รายการ" },
  { key: "tag", label: "แท็ก" },
  { key: "mic", label: "อัดเสียง" },
  { key: "pen", label: "วาดรูป" },
];

// ---- the editor ----

export function openEditor(host, ctx, entry, opts = {}) {
  if (typeof document === "undefined") return () => {}; // node tests: no DOM
  const isNew = Boolean(opts.isNew);
  const onClose = typeof opts.onClose === "function" ? opts.onClose : () => {};
  const source = normalize({ entries: [entry] }).entries[0];
  const draft = source ? JSON.parse(JSON.stringify(source)) : newEntry(ctx.today ? ctx.today() : todayIso(), Date.now());
  const original = JSON.parse(JSON.stringify(draft));
  const sessionRefs = [];
  const setChrome = typeof ctx.setChrome === "function" ? (o) => ctx.setChrome(o) : () => {};
  const media = ctx.media || { put: async () => "", get: async () => null, remove: async () => {} };
  const art =
    typeof ctx.art === "function" ? ctx.art : (name, emoji, cls) => h("span", { class: cls + " p-emoji", "aria-hidden": "true" }, emoji);
  const mountPoint = host || document.body;

  let closed = false;
  let lastField = "body";
  let openKey = "";
  let menuWrap = null;
  let dateInput = null;

  const root = h("div", { class: "dy-editor dy-bg-" + draft.bg, role: "dialog", "aria-modal": "true", "aria-label": "ไดอารี่" });

  // top bar
  const backBtn = h("button", { type: "button", class: "dy-icon-btn", "aria-label": "กลับ", onclick: () => onBack() }, "‹");
  const menuBtn = h("button", { type: "button", class: "dy-icon-btn", "aria-label": "เมนูอื่น ๆ", "aria-haspopup": "true", onclick: () => toggleMenu() }, "⋯");
  const saveBtn = h("button", { type: "button", class: "dy-save", onclick: () => onSave() }, "บันทึก");
  const top = h("div", { class: "dy-top" }, backBtn, h("span", { class: "p-grow" }), menuBtn, saveBtn);

  // date + mood row
  const dayEl = h("span", { class: "dy-day" });
  const monthEl = h("span", { class: "dy-month" });
  const dateBtn = h("button", { type: "button", class: "dy-date", "aria-label": "เลือกวันที่", onclick: () => openDate() }, dayEl, monthEl);
  const moodBtn = h("button", { type: "button", class: "dy-mood", onclick: () => togglePanel("mood", buildMoods) });
  const dateRow = h("div", { class: "dy-date-row" }, dateBtn, h("span", { class: "p-grow" }), moodBtn);

  // fields
  const titleEl = h("input", { class: "dy-title", type: "text", placeholder: "หัวข้อ", maxlength: "120", value: draft.title });
  const bodyEl = h("textarea", { class: "dy-body", placeholder: "เขียนเพิ่มเติมที่นี่..." }, draft.body);
  const chips = h("div", { class: "dy-chips" });
  const mediaList = h("div", { class: "dy-media-list" });
  const panelHost = h("div", { class: "dy-panels" });

  // toolbar
  const toolButtons = new Map();
  const toolbar = h("div", { class: "dy-tools", role: "toolbar", "aria-label": "เครื่องมือ" });
  for (const tool of TOOLS) {
    const btn = h("button", { type: "button", class: "dy-tool", "aria-label": tool.label, onclick: () => runTool(tool.key) });
    btn.appendChild(icon(tool.key));
    toolButtons.set(tool.key, btn);
    toolbar.append(btn);
  }

  root.append(top, dateRow, titleEl, bodyEl, chips, mediaList, panelHost, toolbar);
  mountPoint.appendChild(root);
  setChrome({ header: false, tabbar: false });

  // ---- state helpers ----

  function syncDraft() {
    draft.title = titleEl.value;
    draft.body = bodyEl.value;
  }

  function setBg(value) {
    draft.bg = value;
    root.className = "dy-editor dy-bg-" + value;
  }

  function paintDate() {
    const label = dateLabel(draft.iso);
    dayEl.textContent = label.day;
    monthEl.textContent = label.month + " ▾";
  }

  function paintMood() {
    clear(moodBtn);
    const mood = MOODS.find((m) => m.value === draft.mood) || MOODS[0];
    moodBtn.setAttribute("aria-label", "อารมณ์: " + mood.label);
    moodBtn.append(art("mood-" + mood.value, mood.emoji, "dy-mood-img"));
  }

  function applyStyle() {
    const size = SIZES.find((s) => s.value === draft.style.size) || SIZES[1];
    bodyEl.style.fontSize = size.px + "px";
    bodyEl.style.color = draft.style.color;
    bodyEl.style.fontWeight = draft.style.bold ? "700" : "400";
    bodyEl.style.textAlign = draft.style.align;
  }

  function grow() {
    bodyEl.style.height = "auto";
    bodyEl.style.height = (bodyEl.scrollHeight || 0) + "px";
  }

  function paintChips() {
    clear(chips);
    if (draft.tags.length === 0) {
      chips.hidden = true;
      return;
    }
    chips.hidden = false;
    for (const tag of draft.tags) {
      chips.append(
        h("button", { type: "button", class: "p-chip dy-chip", "aria-label": "เอาแท็ก " + tag + " ออก", onclick: () => {
          draft.tags = draft.tags.filter((t) => t !== tag);
          paintChips();
        } }, tag, " ×"),
      );
    }
  }

  function paintMedia() {
    releaseMedia(mediaList);
    clear(mediaList);
    mediaList.hidden = draft.media.length === 0;
    for (const item of draft.media) {
      mediaList.append(
        renderMedia(item, ctx, {
          onRemove: async () => {
            if (!(await ctx.confirm("ลบรายการนี้?"))) return;
            draft.media = draft.media.filter((m) => m.id !== item.id);
            syncDraft();
            paintMedia();
          },
        }),
      );
    }
  }

  function pushMedia(items) {
    if (!Array.isArray(items) || items.length === 0) return;
    draft.media.push(...items);
    for (const item of items) if (item && item.kind !== "sticker" && typeof item.ref === "string") sessionRefs.push(item.ref);
    syncDraft();
    paintMedia();
  }

  // ---- fields ----

  titleEl.addEventListener("input", () => {
    draft.title = titleEl.value;
  });
  titleEl.addEventListener("focus", () => {
    lastField = "title";
  });

  bodyEl.addEventListener("focus", () => {
    lastField = "body";
  });
  bodyEl.addEventListener("input", () => {
    draft.body = bodyEl.value;
    grow();
  });
  bodyEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const res = continueList(bodyEl.value, bodyEl.selectionStart);
    if (!res) return;
    e.preventDefault();
    setBody(res.text, res.caret);
  });
  bodyEl.addEventListener("click", () => {
    setTimeout(() => maybeToggleCheck(), 0);
  });
  bodyEl.addEventListener("keyup", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home") maybeToggleCheck();
  });

  function maybeToggleCheck() {
    const at = caretInCheckbox(bodyEl.value, bodyEl.selectionStart);
    if (at < 0) return;
    setBody(toggleChecklistLine(bodyEl.value, at), bodyEl.selectionStart, false);
  }

  function setBody(text, caret, syncCaret = true) {
    bodyEl.value = text;
    draft.body = text;
    if (syncCaret) {
      bodyEl.focus();
      try {
        bodyEl.setSelectionRange(caret, caret);
      } catch {
        /* ignore */
      }
    }
    grow();
  }

  function insertEmoji(emoji) {
    const field = lastField === "title" ? titleEl : bodyEl;
    const start = field.selectionStart === null || field.selectionStart === undefined ? field.value.length : field.selectionStart;
    const end = field.selectionEnd === null || field.selectionEnd === undefined ? start : field.selectionEnd;
    const res = insertAt(field.value, start, end, emoji);
    field.value = res.text;
    syncDraft();
    field.focus();
    try {
      field.setSelectionRange(res.caret, res.caret);
    } catch {
      /* ignore */
    }
    if (field === bodyEl) grow();
  }

  // ---- date ----

  function openDate() {
    if (!dateInput) {
      dateInput = h("input", { type: "date", class: "dy-date-input", value: isIso(draft.iso) ? draft.iso : "" });
      dateInput.addEventListener("change", () => {
        if (!isIso(dateInput.value)) return;
        draft.iso = dateInput.value;
        dateInput.value = draft.iso;
        paintDate();
      });
      root.append(dateInput);
    }
    dateInput.value = isIso(draft.iso) ? draft.iso : "";
    if (typeof dateInput.showPicker === "function") {
      try {
        dateInput.showPicker();
        return;
      } catch {
        /* fall through to focus + click */
      }
    }
    dateInput.focus();
    dateInput.click();
  }

  // ---- panels ----

  function closePanel() {
    openKey = "";
    clear(panelHost);
    for (const btn of toolButtons.values()) btn.classList.remove("on");
    moodBtn.classList.remove("on");
    if (menuWrap) {
      menuWrap.remove();
      menuWrap = null;
    }
  }

  function togglePanel(key, build) {
    if (openKey === key) {
      closePanel();
      return;
    }
    closePanel();
    openKey = key;
    const btn = key === "mood" ? moodBtn : toolButtons.get(key);
    if (btn) btn.classList.add("on");
    const panel = h("div", { class: "dy-panel", role: "dialog", "aria-label": key === "mood" ? "อารมณ์" : btn ? btn.getAttribute("aria-label") : "" });
    panel.append(build());
    panelHost.append(panel);
  }

  function panelTitle(text) {
    return h("p", { class: "dy-panel-title" }, text);
  }

  function buildBgs() {
    const wrap = h("div", { class: "dy-sw-grid" });
    for (const bg of BGS) {
      const btn = h(
        "button",
        {
          type: "button",
          class: "dy-swatch dy-bg-" + bg.value,
          "aria-label": bg.label,
          "aria-pressed": String(draft.bg === bg.value),
          onclick: () => {
            setBg(bg.value);
            for (const b of wrap.children) b.setAttribute("aria-pressed", String(b === btn));
          },
        },
        h("span", { class: "dy-swatch-label" }, bg.label),
      );
      wrap.append(btn);
    }
    return h("div", { class: "dy-panel-body" }, panelTitle("พื้นหลัง"), wrap);
  }

  function buildMoods() {
    const wrap = h("div", { class: "dy-mood-grid" });
    for (const mood of MOODS) {
      const btn = h(
        "button",
        {
          type: "button",
          class: "dy-mood-pick",
          "aria-label": mood.label,
          "aria-pressed": String(draft.mood === mood.value),
          onclick: () => {
            draft.mood = mood.value;
            paintMood();
            closePanel();
          },
        },
        art("mood-" + mood.value, mood.emoji, "dy-mood-img"),
        h("span", { class: "dy-mood-label" }, mood.label),
      );
      wrap.append(btn);
    }
    return h("div", { class: "dy-panel-body" }, panelTitle("วันนี้รู้สึก"), wrap);
  }

  function buildStyle() {
    const sizeRow = h(
      "div",
      { class: "dy-row" },
      SIZES.map((size) =>
        h(
          "button",
          {
            type: "button",
            class: "p-chip dy-opt",
            "aria-pressed": String(draft.style.size === size.value),
            onclick: () => {
              draft.style.size = size.value;
              applyStyle();
              markRow(sizeRow, "aria-pressed", SIZES.map((s) => s.value), draft.style.size);
            },
          },
          size.label,
        ),
      ),
    );
    const boldBtn = h(
      "button",
      {
        type: "button",
        class: "p-chip dy-opt dy-bold",
        "aria-pressed": String(draft.style.bold),
        onclick: () => {
          draft.style.bold = !draft.style.bold;
          boldBtn.setAttribute("aria-pressed", String(draft.style.bold));
          applyStyle();
        },
      },
      "ตัวหนา",
    );
    const alignRow = h(
      "div",
      { class: "dy-row" },
      ALIGNS.map((align) =>
        h(
          "button",
          {
            type: "button",
            class: "p-chip dy-opt",
            "aria-pressed": String(draft.style.align === align.value),
            onclick: () => {
              draft.style.align = align.value;
              applyStyle();
              markRow(alignRow, "aria-pressed", ALIGNS.map((a) => a.value), draft.style.align);
            },
          },
          align.label,
        ),
      ),
    );
    const inkRow = h(
      "div",
      { class: "dy-row dy-ink-row" },
      INK.map((ink) =>
        h("button", {
          type: "button",
          class: "dy-ink",
          style: `background:${ink.value}`,
          "aria-label": "สี" + ink.label,
          "aria-pressed": String(draft.style.color === ink.value),
          onclick: (e) => {
            draft.style.color = ink.value;
            applyStyle();
            for (const b of e.currentTarget.parentNode.children) {
              b.setAttribute("aria-pressed", String(b === e.currentTarget));
            }
          },
        }),
      ),
    );
    return h("div", { class: "dy-panel-body" }, panelTitle("ตัวอักษร"), sizeRow, h("div", { class: "dy-row" }, boldBtn), alignRow, inkRow);
  }

  function markRow(row, attr, values, current) {
    [...row.children].forEach((btn, i) => btn.setAttribute(attr, String(values[i] === current)));
  }

  function buildList() {
    return h(
      "div",
      { class: "dy-panel-body" },
      panelTitle("รายการ"),
      h(
        "div",
        { class: "dy-row" },
        h("button", { type: "button", class: "p-btn dy-opt", onclick: () => applyList("bullet") }, "• หัวข้อย่อย"),
        h("button", { type: "button", class: "p-btn dy-opt", onclick: () => applyList("check") }, "☐ เช็กลิสต์"),
      ),
    );
  }

  function applyList(kind) {
    const at = lineIndexAt(bodyEl.value, bodyEl.selectionStart);
    const next = applyListPrefix(bodyEl.value, at, kind);
    const start = lineStartOf(next, at);
    setBody(next, start);
    closePanel();
  }

  function buildTags() {
    const wrap = h("div", { class: "dy-row dy-wrap" });
    const db = ctx.store.get("diary");
    const tags = allTags(db);
    if (tags.length === 0) wrap.append(h("span", { class: "p-sub" }, "ยังไม่มีแท็ก"));
    for (const tag of tags) {
      wrap.append(
        h(
          "button",
          {
            type: "button",
            class: "p-chip" + (draft.tags.includes(tag) ? " on" : ""),
            "aria-pressed": String(draft.tags.includes(tag)),
            onclick: (e) => {
              if (draft.tags.includes(tag)) draft.tags = draft.tags.filter((t) => t !== tag);
              else if (draft.tags.length >= MAX_TAGS) {
                ctx.toast("แท็กครบ " + MAX_TAGS + " แล้ว");
                return;
              } else draft.tags.push(tag);
              e.currentTarget.classList.toggle("on", draft.tags.includes(tag));
              e.currentTarget.setAttribute("aria-pressed", String(draft.tags.includes(tag)));
              paintChips();
            },
          },
          tag,
        ),
      );
    }
    const input = h("input", { type: "text", class: "p-input dy-tag-input", placeholder: "แท็กใหม่", maxlength: String(MAX_TAG) });
    const add = () => {
      const tag = input.value.trim().slice(0, MAX_TAG);
      if (tag === "") return;
      if (draft.tags.includes(tag)) {
        input.value = "";
        return;
      }
      if (draft.tags.length >= MAX_TAGS) {
        ctx.toast("แท็กครบ " + MAX_TAGS + " แล้ว");
        return;
      }
      draft.tags.push(tag);
      paintChips();
      syncDraft();
      const panel = panelHost.querySelector(".dy-panel");
      if (panel) {
        clear(panel);
        panel.append(buildTags());
      }
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        add();
      }
    });
    return h(
      "div",
      { class: "dy-panel-body" },
      panelTitle("แท็ก"),
      wrap,
      h("div", { class: "dy-row" }, input, h("button", { type: "button", class: "p-btn", onclick: add }, "เพิ่ม")),
    );
  }

  // ---- menu (⋯) ----

  function toggleMenu() {
    if (menuWrap) {
      closePanel();
      return;
    }
    closePanel();
    menuWrap = h("div", { class: "dy-menu-wrap" });
    const menu = h("div", { class: "dy-menu", role: "menu" });
    menu.append(
      h("button", { type: "button", class: "dy-menu-row", role: "menuitem", onclick: () => copyText() }, "คัดลอกข้อความ"),
    );
    if (!isNew) {
      menu.append(
        h("button", { type: "button", class: "dy-menu-row dy-danger", role: "menuitem", onclick: () => onDelete() }, "ลบไดอารี่นี้"),
      );
    }
    menuWrap.append(menu);
    menuWrap.addEventListener("click", (e) => {
      if (e.target === menuWrap) closePanel();
    });
    root.append(menuWrap);
  }

  async function copyText() {
    const text = titleEl.value + "\n" + bodyEl.value;
    closePanel();
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") throw new Error("no-clipboard");
      await navigator.clipboard.writeText(text);
      ctx.toast("คัดลอกแล้ว");
    } catch {
      ctx.toast("คัดลอกไม่ได้");
    }
  }

  // ---- toolbar ----

  function runTool(key) {
    if (key === "bg") return togglePanel("bg", buildBgs);
    if (key === "style") return togglePanel("style", buildStyle);
    if (key === "list") return togglePanel("list", buildList);
    if (key === "tag") return togglePanel("tag", buildTags);
    closePanel();
    if (key === "image") return addImages();
    if (key === "sticker") return addSticker();
    if (key === "emoji") return addEmoji();
    if (key === "mic") return addVoice();
    if (key === "pen") return addDrawing();
  }

  async function addImages() {
    const items = await pickImages(ctx);
    pushMedia(items);
  }

  async function addSticker() {
    const name = await pickSticker(ctx);
    if (!name) return;
    draft.media.push({ id: "a_" + uid(), kind: "sticker", ref: name });
    syncDraft();
    paintMedia();
  }

  async function addEmoji() {
    const emoji = await pickEmoji(ctx);
    if (emoji) insertEmoji(emoji);
  }

  async function addVoice() {
    const item = await recordVoice(ctx);
    if (item) pushMedia([item]);
  }

  async function addDrawing() {
    const item = await drawPad(ctx);
    if (item) pushMedia([item]);
  }

  // ---- open / close / save / delete / back ----

  function close() {
    if (closed) return;
    closed = true;
    releaseMedia(root);
    root.remove();
    setChrome({ header: true, tabbar: true });
  }

  async function removeRefs(refs) {
    for (const ref of refs) {
      try {
        await media.remove(ref);
      } catch {
        /* the ref is gone already */
      }
    }
  }

  async function onBack() {
    syncDraft();
    if (!isDirty(original, draft)) {
      close();
      onClose(null);
      return;
    }
    if (!(await ctx.confirm("ทิ้งสิ่งที่แก้ไข?"))) return;
    await removeRefs(sessionRefsToDelete(original, draft, sessionRefs, false));
    close();
    onClose(null);
  }

  async function onSave() {
    syncDraft();
    const current = normalize(ctx.store.get("diary"));
    const next = saveEntry(current, draft, Date.now());
    if (JSON.stringify(next) === JSON.stringify(current)) {
      ctx.toast("ยังไม่ได้เขียนอะไร");
      return;
    }
    ctx.store.set("diary", next);
    await removeRefs(sessionRefsToDelete(original, draft, sessionRefs, true));
    ctx.toast("บันทึกแล้ว");
    close();
    onClose(draft);
  }

  async function onDelete() {
    closePanel();
    if (!(await ctx.confirm("ลบไดอารี่นี้?"))) return;
    ctx.store.set("diary", deleteEntry(normalize(ctx.store.get("diary")), draft.id));
    await removeRefs([...new Set([...mediaRefs(original), ...sessionRefs])]);
    close();
    onClose(null);
  }

  paintDate();
  paintMood();
  applyStyle();
  paintChips();
  paintMedia();
  titleEl.addEventListener("input", grow);
  grow();
  if (isNew) titleEl.focus();

  return close;
}
