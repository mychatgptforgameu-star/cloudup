// planner/features/reading.js — บันทึกการอ่าน: books, page progress, reading sessions.
// Pure model (no DOM at import time) + mount(). See planner/SPEC.md for the feature contract.
import { uid, clamp, isIso } from "../util.js";

export const STATUSES = [
  { id: "reading", label: "กำลังอ่าน" },
  { id: "want", label: "อยากอ่าน" },
  { id: "done", label: "อ่านจบแล้ว" },
];

const STATUS_IDS = new Set(STATUSES.map((s) => s.id));

function statusOk(value) {
  return STATUS_IDS.has(value) ? value : "want";
}
function cleanStr(value) {
  return typeof value === "string" ? value.trim() : "";
}
function cleanCount(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function cleanRating(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? clamp(n, 0, 5) : 0;
}
function cleanIso(value) {
  return isIso(value) ? value : "";
}
function booksOf(data) {
  return Array.isArray(data && data.books) ? data.books : [];
}
function cleanSessions(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const session of raw) {
    if (!session || typeof session !== "object") continue;
    if (!isIso(session.iso)) continue;
    const pages = cleanCount(session.pages);
    if (!pages) continue;
    const hit = out.find((s) => s.iso === session.iso);
    if (hit) hit.pages += pages;
    else out.push({ iso: session.iso, pages });
  }
  return out;
}
function cleanBook(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = cleanStr(raw.id);
  const title = cleanStr(raw.title);
  if (!id || !title) return null;
  const pages = cleanCount(raw.pages);
  const page = pages > 0 ? Math.min(cleanCount(raw.page), pages) : cleanCount(raw.page);
  return {
    id,
    title,
    author: cleanStr(raw.author),
    pages,
    page,
    status: statusOk(raw.status),
    rating: cleanRating(raw.rating),
    started: cleanIso(raw.started),
    finished: cleanIso(raw.finished),
    note: cleanStr(raw.note),
    sessions: cleanSessions(raw.sessions),
  };
}

export function empty() {
  return { books: [] };
}

export function normalize(raw) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw && raw.books) ? raw.books : []) {
    let book = null;
    try {
      book = cleanBook(entry);
    } catch {
      book = null;
    }
    if (!book || seen.has(book.id)) continue;
    seen.add(book.id);
    out.push(book);
  }
  return { books: out };
}

function withStatus(book, status, today) {
  const next = { ...book, status };
  if (status === "reading" && !next.started) next.started = cleanIso(today);
  if (status === "done" && !next.finished) next.finished = cleanIso(today);
  return next;
}

export function addBook(data, values, today) {
  const v = values || {};
  const title = cleanStr(v.title);
  if (!title) return data;
  const status = statusOk(v.status);
  const book = {
    id: uid(),
    title,
    author: cleanStr(v.author),
    pages: cleanCount(v.pages),
    page: 0,
    status,
    rating: 0,
    started: status === "reading" ? cleanIso(today) : "",
    finished: status === "done" ? cleanIso(today) : "",
    note: cleanStr(v.note),
    sessions: [],
  };
  return { ...data, books: [...booksOf(data), book] };
}

export function editBook(data, id, values, today) {
  const v = values || {};
  const books = booksOf(data);
  const at = books.findIndex((b) => b && b.id === id);
  if (at < 0) return data;
  const book = books[at];
  const title = cleanStr(v.title);
  if (!title) return data;
  const pages = v.pages === undefined ? book.pages : cleanCount(v.pages);
  let next = {
    ...book,
    title,
    pages,
    page: pages > 0 ? Math.min(book.page, pages) : book.page,
    author: v.author === undefined ? book.author : cleanStr(v.author),
    note: v.note === undefined ? book.note : cleanStr(v.note),
  };
  const status = v.status === undefined ? book.status : statusOk(v.status);
  if (status !== book.status) next = withStatus(next, status, today);
  else next = { ...next, status };
  return { ...data, books: books.map((b, i) => (i === at ? next : b)) };
}

export function deleteBook(data, id) {
  const books = booksOf(data);
  if (!books.some((b) => b && b.id === id)) return data;
  return { ...data, books: books.filter((b) => b && b.id !== id) };
}

export function logReading(data, id, newPage, today) {
  const books = booksOf(data);
  const at = books.findIndex((b) => b && b.id === id);
  if (at < 0) return data;
  const book = books[at];
  let page = cleanCount(newPage);
  if (book.pages > 0) page = Math.min(page, book.pages);
  const increase = page - book.page;
  let next = { ...book, page };
  const day = cleanIso(today);
  if (increase > 0) {
    const sessions = Array.isArray(book.sessions) ? book.sessions : [];
    const exists = sessions.some((s) => s && s.iso === day);
    if (day) {
      next.sessions = exists
        ? sessions.map((s) => (s.iso === day ? { ...s, pages: s.pages + increase } : s))
        : [...sessions, { iso: day, pages: increase }];
    }
    const target = book.pages > 0 && page >= book.pages ? "done" : "reading";
    next = withStatus(next, target, today);
    if (target === "done" && day) next.finished = day;
  }
  return { ...data, books: books.map((b, i) => (i === at ? next : b)) };
}

export function setStatus(data, id, status, today) {
  const books = booksOf(data);
  const at = books.findIndex((b) => b && b.id === id);
  if (at < 0) return data;
  const next = statusOk(status);
  if (next === books[at].status) return data;
  return { ...data, books: books.map((b, i) => (i === at ? withStatus(b, next, today) : b)) };
}

export function setRating(data, id, rating) {
  const books = booksOf(data);
  const at = books.findIndex((b) => b && b.id === id);
  if (at < 0) return data;
  const value = cleanRating(rating);
  const next = value === books[at].rating ? 0 : value;
  return { ...data, books: books.map((b, i) => (i === at ? { ...b, rating: next } : b)) };
}

export function progress(book) {
  const pages = Math.floor(Number(book && book.pages));
  if (!(pages > 0)) return 0;
  const page = clamp(Math.floor(Number(book && book.page) || 0), 0, pages);
  return Math.round((page / pages) * 100);
}

export function stats(data, year) {
  const y = String(year ?? "");
  let finished = 0;
  let pagesRead = 0;
  for (const book of booksOf(data)) {
    if (!book) continue;
    if (typeof book.finished === "string" && book.finished.slice(0, 4) === y) finished += 1;
    for (const session of Array.isArray(book.sessions) ? book.sessions : []) {
      if (session && typeof session.iso === "string" && session.iso.slice(0, 4) === y) pagesRead += cleanCount(session.pages);
    }
  }
  return { finished, pagesRead };
}

function onDate(data, iso) {
  if (!isIso(iso)) return [];
  const out = [];
  for (const book of booksOf(data)) {
    if (!book) continue;
    for (const session of Array.isArray(book.sessions) ? book.sessions : []) {
      if (session && session.iso === iso && session.pages > 0) out.push({ text: "อ่าน " + book.title + " " + session.pages + " หน้า", done: true });
    }
  }
  for (const book of booksOf(data)) {
    if (book && book.finished === iso) out.push({ text: "อ่านจบ " + book.title, done: true });
  }
  return out;
}

function mount(el, ctx) {
  const h = ctx.h;
  const root = h("div", { class: "pf-reading" });
  el.appendChild(root);
  let filter = null;
  let unsub = null;

  const read = () => normalize(ctx.store.get("reading"));
  const commit = (next) => {
    ctx.store.set("reading", next);
    if (!unsub) render();
  };
  const fields = (book) => [
    { name: "title", label: "ชื่อหนังสือ", type: "text", value: book ? book.title : "", required: true, placeholder: "ชื่อหนังสือ" },
    { name: "author", label: "ผู้เขียน", type: "text", value: book ? book.author : "" },
    { name: "pages", label: "จำนวนหน้า (0 = ไม่ทราบ)", type: "number", value: book ? book.pages : 0, min: 0, step: 1 },
    {
      name: "status",
      label: "สถานะ",
      type: "select",
      value: book ? book.status : "want",
      options: STATUSES.map((s) => ({ value: s.id, label: s.label })),
    },
    { name: "note", label: "โน้ต", type: "textarea", value: book ? book.note : "" },
  ];

  async function openAdd() {
    const values = await ctx.sheet({ title: "เพิ่มหนังสือ", submitLabel: "เพิ่ม", fields: fields(null) });
    if (!values) return;
    commit(addBook(read(), values, ctx.today()));
  }

  async function openEdit(book) {
    const values = await ctx.sheet({ title: "แก้ไขหนังสือ", submitLabel: "บันทึก", danger: { label: "ลบ" }, fields: fields(book) });
    if (!values) return;
    if (values.__danger) {
      const ok = await ctx.confirm('ลบหนังสือ "' + book.title + '" ?');
      if (ok) {
        commit(deleteBook(read(), book.id));
        ctx.toast("ลบแล้ว");
      }
      return;
    }
    commit(editBook(read(), book.id, values, ctx.today()));
  }

  async function openLog(book) {
    const values = await ctx.sheet({
      title: "บันทึกการอ่าน",
      submitLabel: "บันทึก",
      fields: [
        { name: "page", label: "อ่านถึงหน้า", type: "number", value: book.page, min: 0, max: book.pages > 0 ? book.pages : undefined, step: 1 },
      ],
    });
    if (!values) return;
    const page = values.page === null || values.page === undefined ? book.page : Number(values.page);
    commit(logReading(read(), book.id, Number.isFinite(page) ? page : book.page, ctx.today()));
    ctx.toast("บันทึกแล้ว");
  }

  function starRow(book) {
    const row = h("div", { class: "pf-stars" });
    for (let n = 1; n <= 5; n += 1) {
      const on = n <= book.rating;
      row.appendChild(
        h(
          "button",
          {
            class: "pf-star" + (on ? " on" : ""),
            type: "button",
            "aria-label": "ให้ " + n + " ดาว",
            "aria-pressed": on ? "true" : "false",
            onclick: () => commit(setRating(read(), book.id, n)),
          },
          "★",
        ),
      );
    }
    return row;
  }

  function bookCard(book) {
    const label = (STATUSES.find((s) => s.id === book.status) || STATUSES[1]).label;
    const pages = book.pages > 0 ? book.page + "/" + book.pages + " หน้า" : book.page + " หน้า";
    return h(
      "article",
      { class: "p-card pf-book" },
      h("button", { class: "pf-title-btn", type: "button", onclick: () => openEdit(book) }, h("span", { class: "p-title" }, book.title)),
      book.author ? h("p", { class: "p-sub" }, book.author) : null,
      h(
        "div",
        { class: "pf-progress-row" },
        h("div", { class: "p-progress p-grow", role: "progressbar", "aria-valuenow": progress(book), "aria-valuemin": 0, "aria-valuemax": 100 }, h("i", { style: "width:" + progress(book) + "%" })),
        h("span", { class: "pf-pages" }, pages),
      ),
      h(
        "div",
        { class: "p-row pf-meta" },
        h("span", { class: "p-chip pf-status st-" + book.status }, label),
        h("span", { class: "p-grow" }),
        h("button", { class: "p-btn small", type: "button", onclick: () => openLog(book) }, "บันทึกการอ่าน"),
      ),
      starRow(book),
    );
  }

  function chips() {
    const row = h("div", { class: "pf-chips", role: "group", "aria-label": "กรองตามสถานะ" });
    const item = (id, label) => {
      const on = filter === id;
      row.appendChild(
        h(
          "button",
          {
            class: "p-chip" + (on ? " on" : ""),
            type: "button",
            "aria-pressed": on ? "true" : "false",
            onclick: () => {
              filter = id;
              render();
            },
          },
          label,
        ),
      );
    };
    item("all", "ทั้งหมด");
    for (const status of STATUSES) item(status.id, status.label);
    return row;
  }

  function render() {
    const scroll = typeof document !== "undefined" && document.scrollingElement ? document.scrollingElement.scrollTop : 0;
    ctx.clear(root);
    const data = read();
    if (filter === null) filter = data.books.some((b) => b.status === "reading") ? "reading" : "all";
    if (!data.books.length) {
      root.appendChild(
        h(
          "div",
          { class: "p-empty" },
          ctx.art("empty-pets", "📚", "pf-empty-art"),
          h("p", null, "ยังไม่มีหนังสือ — เพิ่มเล่มแรกที่อยากอ่านเลย"),
          h("button", { class: "p-btn primary", type: "button", onclick: openAdd }, "เพิ่มหนังสือ"),
        ),
      );
    } else {
      const year = String(ctx.today()).slice(0, 4);
      const sum = stats(data, year);
      root.appendChild(h("div", { class: "p-card pf-stats" }, h("p", { class: "p-title" }, "อ่านจบปีนี้ " + sum.finished + " เล่ม · อ่านไป " + sum.pagesRead + " หน้า")));
      root.appendChild(chips());
      const shown = filter === "all" ? data.books : data.books.filter((b) => b.status === filter);
      if (!shown.length) root.appendChild(h("p", { class: "p-sub pf-none" }, "ไม่มีหนังสือในหมวดนี้"));
      const list = h("div", { class: "p-stack pf-list" });
      for (const book of shown) list.appendChild(bookCard(book));
      root.appendChild(list);
      root.appendChild(h("div", { class: "pf-foot" }, h("button", { class: "p-btn primary", type: "button", onclick: openAdd }, "เพิ่มหนังสือ")));
    }
    if (typeof document !== "undefined" && document.scrollingElement) document.scrollingElement.scrollTop = scroll;
  }

  if (typeof ctx.subscribe === "function") {
    unsub = ctx.subscribe((section) => {
      if (!section || section === "reading") render();
    });
  }
  render();
  return () => {
    if (unsub) unsub();
    if (typeof root.remove === "function") root.remove();
    else el.removeChild(root);
  };
}

export const feature = {
  id: "reading",
  title: "บันทึกการอ่าน",
  group: "note",
  icon: "./planner/art/reading.webp",
  emoji: "📚",
  empty,
  normalize,
  onDate,
  mount,
};
