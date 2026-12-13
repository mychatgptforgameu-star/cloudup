// planner/features/diary-list.js — diary list screen: search, tag filter, month groups, open the editor.
// Pure helpers are node-safe; the UI only touches the DOM when document exists.
import { h, clear } from "../dom.js";
import { todayIso, weekday, thaiMonth, TH_DAYS_SHORT } from "../util.js";
import { normalize, newEntry, sortedEntries, search, byTag, allTags, preview } from "./diary.js";
import { MOODS, DEFAULT_MOOD } from "./diary-const.js";
import { openEditor } from "./diary-editor.js";
import { stickerEmoji } from "./diary-tools.js";

const NO_RESULT = "ไม่พบไดอารี่ที่ค้นหา";
const EMPTY_TEXT = "ยังไม่มีไดอารี่ เริ่มเขียนวันแรกกันเลย";

// The one mounted list (a new entry asked for elsewhere lands here). null = no list on screen.
let mounted = null;
let pending = false;

// Ask for a fresh entry: open it at once on the mounted list, else after the next mount's first render.
export function requestNew() {
  if (mounted && typeof mounted.openNew === "function") {
    mounted.openNew();
    return;
  }
  pending = true;
}

// Read and clear the pending flag (tests, mountList).
export function consumePending() {
  const value = pending;
  pending = false;
  return value;
}

const moodEmoji = (value) => {
  const mood = MOODS.find((m) => m.value === value);
  return mood ? mood.emoji : MOODS.find((m) => m.value === DEFAULT_MOOD).emoji;
};

// [{ key, title, entries }] by month key, first-seen order, Thai month title. Input order kept inside a group.
export function groupByMonth(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const groups = new Map();
  for (const entry of list) {
    if (!entry || typeof entry.iso !== "string") continue;
    const key = entry.iso.slice(0, 7);
    if (!groups.has(key)) groups.set(key, { key, title: thaiMonth(key), entries: [] });
    groups.get(key).entries.push(entry);
  }
  return [...groups.values()];
}

// Card fields of one entry. mediaCounts counts image+drawing under "image" and audio under "audio".
export function cardInfo(entry) {
  const src = entry && typeof entry === "object" ? entry : {};
  const iso = typeof src.iso === "string" ? src.iso : "";
  const media = Array.isArray(src.media) ? src.media : [];
  let images = 0;
  let audio = 0;
  let thumb = null;
  for (const item of media) {
    if (!item || typeof item !== "object") continue;
    if (item.kind === "image" || item.kind === "drawing") {
      images++;
      if (!thumb && typeof item.ref === "string" && item.ref !== "") thumb = item.ref;
    } else if (item.kind === "audio") audio++;
  }
  return {
    day: iso.length === 10 ? Number(iso.slice(8, 10)) : 0,
    weekday: iso.length === 10 ? TH_DAYS_SHORT[weekday(iso)] ?? "" : "",
    title: typeof src.title === "string" ? src.title : "",
    preview: preview(src),
    mediaCounts: { image: images, audio: audio },
    thumb,
  };
}

export function mountList(el, ctx) {
  const api = ctx && typeof ctx === "object" ? ctx : {};
  const canDom = typeof document !== "undefined" && el && typeof el.appendChild === "function";
  const read = () => normalize(api.store ? api.store.get("diary") : undefined);
  const todayNow = () => (typeof api.today === "function" ? api.today() : todayIso());
  const art = typeof api.art === "function" ? api.art : (name, emoji) => h("span", { "aria-hidden": "true" }, emoji || "");

  let alive = true;
  let query = "";
  let tag = "";
  let data = read();
  let editorOpen = false;
  let closeEditor = null;
  let paint = () => {};
  let root = null;
  let host = null;
  const urls = [];

  const revokeAll = () => {
    for (const url of urls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }
    urls.length = 0;
  };

  const controller = {
    openNew() {
      if (!alive) return;
      open(newEntry(todayNow(), Date.now()), true);
    },
  };
  mounted = controller;

  function open(entry, isNew) {
    editorOpen = true;
    if (canDom) {
      root.hidden = true;
      clear(host);
    }
    closeEditor = openEditor(canDom ? host : null, api, entry, {
      isNew,
      onClose: () => {
        editorOpen = false;
        closeEditor = null;
        if (!alive) return;
        if (canDom) {
          clear(host);
          root.hidden = false;
        }
        data = read();
        paint();
      },
    });
  }

  if (canDom) {
    root = h("div", { class: "pf-diary" });
    host = h("div", { class: "pf-diary-editor" });
    el.append(root, host);

    const searchInput = h("input", {
      class: "p-input pf-diary-search",
      type: "search",
      placeholder: "ค้นหาไดอารี่",
      "aria-label": "ค้นหาไดอารี่",
      value: query,
      oninput: (e) => {
        query = e.target.value;
        paint();
      },
    });
    const writeBtn = h(
      "button",
      { class: "p-btn primary pf-diary-new", type: "button", onclick: () => open(newEntry(todayNow(), Date.now()), true) },
      "+ เขียน",
    );
    const chipsRow = h("div", { class: "pf-diary-chips" });
    const listWrap = h("div", { class: "pf-diary-list" });
    root.append(h("div", { class: "pf-diary-top" }, searchInput, writeBtn), chipsRow, listWrap);

    const scrollNow = () => {
      try {
        return (document.scrollingElement || document.documentElement).scrollTop;
      } catch {
        return 0;
      }
    };
    const restore = (y) => {
      try {
        (document.scrollingElement || document.documentElement).scrollTop = y;
      } catch {
        /* ignore */
      }
    };

    const chip = (label, active, onclick) =>
      h(
        "button",
        {
          class: "p-chip pf-diary-chip" + (active ? " on" : ""),
          type: "button",
          "aria-pressed": active ? "true" : "false",
          onclick,
        },
        label,
      );

    function paintChips(tags) {
      clear(chipsRow);
      if (tags.length === 0) {
        chipsRow.hidden = true;
        return;
      }
      chipsRow.hidden = false;
      chipsRow.append(
        chip("ทั้งหมด", tag === "", () => {
          tag = "";
          paint();
        }),
        ...tags.map((name) =>
          chip(name, tag === name, () => {
            tag = tag === name ? "" : name;
            paint();
          }),
        ),
      );
    }

    function card(entry) {
      const info = cardInfo(entry);
      const id = typeof entry.id === "string" ? entry.id : "";
      const thumbBox = h("span", { class: "pf-diary-thumb", hidden: !info.thumb });
      if (info.thumb && api.media && typeof api.media.get === "function") {
        const img = h("img", { class: "pf-diary-thumb-img", alt: "" });
        api.media
          .get(info.thumb)
          .then((blob) => {
            if (!alive || !blob) return;
            const url = URL.createObjectURL(blob);
            urls.push(url);
            img.src = url;
            thumbBox.hidden = false;
          })
          .catch(() => {});
        thumbBox.append(img);
      }
      if (!info.thumb && typeof api.art === "function") {
        // no photo/drawing: show the first sticker (felt art, no blob) so the card still has a picture
        const st = (Array.isArray(entry.media) ? entry.media : []).find((m) => m && m.kind === "sticker" && typeof m.ref === "string");
        if (st) {
          thumbBox.append(api.art("st-" + st.ref, stickerEmoji(st.ref), "pf-diary-thumb-img"));
          thumbBox.hidden = false;
        }
      }
      return h(
        "button",
        {
          class: "dy-card dy-bg-" + entry.bg,
          type: "button",
          dataset: { id },
          onclick: () => open(entry, false),
        },
        h(
          "span",
          { class: "pf-diary-date" },
          h("b", { class: "pf-diary-day" }, String(info.day)),
          h("span", { class: "pf-diary-dow" }, info.weekday),
        ),
        h(
          "span",
          { class: "pf-diary-mid" },
          h("span", { class: "pf-diary-title" + (info.title ? "" : " p-sub") }, info.title || "ไม่มีหัวข้อ"),
          info.preview ? h("span", { class: "pf-diary-prev" }, info.preview) : null,
          thumbBox,
          entry.tags.length > 0
            ? h(
                "span",
                { class: "pf-diary-tags" },
                entry.tags.map((name) => h("span", { class: "p-chip pf-diary-tag" }, name)),
              )
            : null,
          info.mediaCounts.image > 0 || info.mediaCounts.audio > 0
            ? h(
                "span",
                { class: "pf-diary-badges" },
                info.mediaCounts.image > 0 ? h("span", { class: "p-sub pf-diary-badge" }, "📷 " + info.mediaCounts.image) : null,
                info.mediaCounts.audio > 0 ? h("span", { class: "p-sub pf-diary-badge" }, "🎙️ " + info.mediaCounts.audio) : null,
              )
            : null,
        ),
        h("span", { class: "pf-diary-mood" }, art("mood-" + entry.mood, moodEmoji(entry.mood), "pf-diary-mood-art")),
      );
    }

    paint = () => {
      if (!alive) return;
      revokeAll();
      const y = scrollNow();
      data = read();
      paintChips(allTags(data));
      clear(listWrap);
      if (data.entries.length === 0) {
        clear(chipsRow);
        chipsRow.hidden = true;
        listWrap.append(h("div", { class: "p-empty pf-diary-empty" }, art("diary", "📔", ""), h("p", {}, EMPTY_TEXT)));
        restore(y);
        return;
      }
      const rows = byTag(search(sortedEntries(data), query), tag);
      if (rows.length === 0) {
        listWrap.append(h("p", { class: "p-sub pf-diary-none" }, NO_RESULT));
        restore(y);
        return;
      }
      for (const group of groupByMonth(rows)) {
        listWrap.append(
          h(
            "section",
            { class: "pf-diary-month", dataset: { month: group.key } },
            h("h2", { class: "pf-diary-month-title" }, group.title),
            group.entries.map(card),
          ),
        );
      }
      restore(y);
    };

    paint();
  }

  const unsub = typeof api.subscribe === "function"
    ? api.subscribe(() => {
        if (!alive || editorOpen) return;
        data = read();
        paint();
      })
    : null;

  if (consumePending()) controller.openNew();

  return () => {
    if (!alive) return;
    alive = false;
    if (unsub) {
      try {
        unsub();
      } catch {
        /* ignore */
      }
    }
    if (closeEditor) {
      try {
        closeEditor();
      } catch {
        /* ignore */
      }
      closeEditor = null;
    }
    revokeAll();
    if (mounted === controller) mounted = null;
  };
}
