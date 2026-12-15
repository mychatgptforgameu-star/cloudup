// planner/shell.js — core shell: routes, plan grid, tab bar, sheets, menu. See SPEC.md "Shell API".
import { h, clear } from "./dom.js";
import { todayIso, parseMoney, clamp, TH_DAYS_SHORT } from "./util.js";
import { FEATURES, featureById } from "./registry.js";
import { createMediaStore } from "./media.js";
import { renderAccount, readAccount, writeAccount, autoBackupDue, normalizeProfile, backupName, personIcon, PROFILE_SECTION } from "./account.js";

const UPLOAD_CARDS = [
  { kind: "upload", id: "media", title: "อัปรูป/วิดีโอ", emoji: "📷", art: "up-media" },
  { kind: "upload", id: "files", title: "ไฟล์อื่น", emoji: "📁", art: "up-files" },
  { kind: "upload", id: "browse", title: "ดูไฟล์", emoji: "☁️", art: "up-browse" },
];

function featureIds(features = FEATURES) {
  return features.filter((f) => f.group === "plan" || f.group === "note").map((f) => f.id);
}

export function parseRoute(hash, features = FEATURES) {
  const value = String(hash || "");
  if (value === "#files") return { name: "files" };
  if (value === "#/upload") return { name: "upload" };
  if (value === "#/calendar") return { name: "calendar" };
  if (value === "#/notes") return { name: "notes" };
  if (value === "#/menu") return { name: "menu" };
  if (value === "#/account") return { name: "account" };
  const match = /^#\/f\/([a-z]+)$/.exec(value);
  if (match && featureIds(features).includes(match[1])) return { name: "feature", id: match[1] };
  return { name: "plan" };
}

function featureCards(features, group) {
  return features
    .filter((f) => f.group === group)
    .map((f) => ({ kind: "feature", id: f.id, title: f.title, emoji: f.emoji, art: f.id }));
}

export function planGroups(features = FEATURES) {
  const groups = [
    { key: "upload", title: "อัพขึ้นอากาศ", cards: UPLOAD_CARDS.map((card) => ({ ...card })) },
    { key: "plan", title: "วางแผน", cards: featureCards(features, "plan") },
    { key: "note", title: "บันทึก", cards: featureCards(features, "note") },
  ];
  return groups.filter((group) => group.cards.length > 0);
}

export function quickActions(features = FEATURES) {
  const list = [{ label: "อัปรูป/วิดีโอขึ้นอากาศ", kind: "upload" }];
  for (const feature of features) {
    if (!Array.isArray(feature.quick)) continue;
    feature.quick.forEach((entry, index) => {
      list.push({ label: entry.label, kind: "feature", featureId: feature.id, index });
    });
  }
  return list;
}

export function backupFileName(iso) {
  return `cloudup-planner-${String(iso)}.json`;
}

// Media-store ids referenced by planner data (diary photos, drawings, voice); stickers are art, not blobs.
export function backupMediaRefs(sections) {
  const entries = sections && sections.diary && Array.isArray(sections.diary.entries) ? sections.diary.entries : [];
  const refs = new Set();
  for (const entry of entries) {
    for (const item of (entry && Array.isArray(entry.media) ? entry.media : [])) {
      if (item && item.kind !== "sticker" && typeof item.ref === "string") refs.add(item.ref);
    }
  }
  return [...refs];
}

export const MAX_BACKUP_BYTES = 200 * 1024 * 1024;

const BLANK_TYPES = new Set(["number", "money"]);

export function convertValues(fields, raw) {
  const values = {};
  const missing = [];
  const source = raw && typeof raw === "object" ? raw : {};
  for (const field of fields || []) {
    const input = source[field.name];
    const first = Array.isArray(input) ? input[0] : input;
    const text = first === undefined || first === null ? "" : String(first).trim();
    if (field.type === "days") {
      const items = Array.isArray(input) ? input : first === undefined || first === null || first === "" ? [] : [first];
      const days = [...new Set(items.map((n) => Math.round(Number(n))).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort(
        (a, b) => a - b,
      );
      values[field.name] = days;
      if (field.required && days.length === 0) missing.push(field.name);
      continue;
    }
    if (field.type === "money" || BLANK_TYPES.has(field.type)) {
      const parsed = field.type === "money" ? parseMoney(text) : text === "" ? NaN : Number(text);
      if (Number.isNaN(parsed)) {
        values[field.name] = null;
        if (field.required) missing.push(field.name);
        continue;
      }
      let value = parsed;
      if (field.type === "number") {
        if (field.min !== undefined && field.min !== null) value = clamp(value, Number(field.min), Number.MAX_SAFE_INTEGER);
        if (field.max !== undefined && field.max !== null) value = clamp(value, -Number.MAX_SAFE_INTEGER, Number(field.max));
        if (field.min !== undefined && field.min !== null && field.max !== undefined && field.max !== null) {
          value = clamp(parsed, Number(field.min), Number(field.max));
        }
      }
      values[field.name] = value;
      continue;
    }
    values[field.name] = text;
    if (field.required && text === "") missing.push(field.name);
  }
  return { ok: missing.length === 0, values, missing };
}

// localStorage for the account settings, guarded (private mode or node: memory fallback).
function accountStorage() {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    /* storage may be blocked */
  }
  const memory = new Map();
  return {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => {
      memory.set(key, String(value));
    },
  };
}

export function createPlanner({ root, tabbar, store, features = FEATURES, hooks = {} }) {
  const call = (name, ...args) => {
    if (typeof hooks[name] === "function") return hooks[name](...args);
    if (name === "autoBackupIfDue") return autoBackupIfDue();
    return undefined;
  };
  const go = (hash) => {
    location.hash = hash;
  };

  let unmountFeature = null;
  const media = createMediaStore();
  let subscriptions = [];
  let pillTimer = null;
  let openSheet = null;
  let toastEl = null;
  let toastTimer = null;

  function track(fn) {
    subscriptions.push(fn);
  }

  function setChrome(opts = {}) {
    root.classList.toggle("ps-no-header", opts.header === false);
    if (tabbar) tabbar.hidden = opts.tabbar === false;
  }

  function unmount() {
    setChrome({});
    if (pillTimer) {
      clearInterval(pillTimer);
      pillTimer = null;
    }
    for (const off of subscriptions) {
      try {
        off();
      } catch {
        /* keep going */
      }
    }
    subscriptions = [];
    if (unmountFeature) {
      try {
        unmountFeature();
      } catch {
        /* keep going */
      }
      unmountFeature = null;
    }
  }

  // ---- art ----
  function art(name, emoji, cls) {
    const img = h("img", { src: `./planner/art/${name}.webp`, alt: "", class: cls, loading: "lazy", decoding: "async" });
    img.addEventListener("error", () => {
      if (!img.parentNode) return;
      img.parentNode.replaceChild(h("span", { class: `${cls} p-emoji`, "aria-hidden": "true" }, emoji), img);
    });
    return img;
  }

  // ---- toast ----
  function toast(text) {
    if (toastEl) toastEl.remove();
    if (toastTimer) clearTimeout(toastTimer);
    toastEl = h("div", { class: "ps-toast", role: "status" }, text);
    document.body.appendChild(toastEl);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.remove();
      toastEl = null;
      toastTimer = null;
    }, 2200);
  }

  // ---- sheet ----
  function sheet(opts = {}) {
    if (openSheet) openSheet(null);
    return new Promise((resolve) => {
      const fields = Array.isArray(opts.fields) ? opts.fields : [];
      const controls = new Map();
      let done = false;

      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";

      const back = h("div", { class: "ps-sheet-back" });
      const panel = h("div", { class: "ps-sheet", role: "dialog", "aria-modal": "true" });

      function close(result) {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey);
        back.remove();
        document.body.style.overflow = previousOverflow;
        if (openSheet === close) openSheet = null;
        resolve(result);
      }
      openSheet = close;

      function onKey(event) {
        if (event.key === "Escape") {
          event.preventDefault();
          close(null);
        } else if (event.key === "Enter" && event.target && event.target.tagName === "INPUT") {
          event.preventDefault();
          submit();
        }
      }

      function fieldControl(field) {
        const name = field.name;
        if (field.type === "textarea") {
          const el = h("textarea", { class: "p-input", rows: 5, id: `ps-f-${name}` }, field.value ?? "");
          controls.set(name, { el, read: () => el.value });
          return el;
        }
        if (field.type === "select") {
          const el = h(
            "select",
            { class: "p-input", id: `ps-f-${name}` },
            (field.options || []).map((o) => {
              const option = h("option", { value: o.value }, o.label);
              if (String(o.value) === String(field.value ?? "")) option.selected = true;
              return option;
            }),
          );
          controls.set(name, { el, read: () => el.value });
          return el;
        }
        if (field.type === "color") {
          let picked = String(field.value ?? (field.options && field.options[0] ? field.options[0].value : ""));
          const buttons = (field.options || []).map((o) => {
            const value = String(o.value);
            const button = h("button", {
              type: "button",
              class: "ps-swatch",
              role: "radio",
              "aria-label": o.label,
              "aria-checked": String(value === picked),
              style: `--sw:${value}`,
              onclick: () => {
                picked = value;
                for (const b of buttons) b.setAttribute("aria-checked", String(b === button));
              },
            });
            if (value === picked) button.classList.add("on");
            return button;
          });
          const wrap = h("div", { class: "ps-swatches", role: "radiogroup", "aria-label": field.label }, buttons);
          const sync = () => {
            for (const b of buttons) b.classList.toggle("on", b === buttons[[...buttons].findIndex((b) => b.getAttribute("aria-checked") === "true")]);
          };
          controls.set(name, { el: wrap, read: () => picked, sync });
          return wrap;
        }
        if (field.type === "days") {
          const picked = new Set(Array.isArray(field.value) ? field.value.map(Number) : []);
          const buttons = TH_DAYS_SHORT.map((label, index) => {
            const button = h("button", {
              type: "button",
              class: `p-chip${picked.has(index) ? " on" : ""}`,
              "aria-pressed": String(picked.has(index)),
              onclick: () => {
                if (picked.has(index)) picked.delete(index);
                else picked.add(index);
                button.classList.toggle("on", picked.has(index));
                button.setAttribute("aria-pressed", String(picked.has(index)));
              },
            }, label);
            return button;
          });
          const wrap = h("div", { class: "ps-days", role: "group", "aria-label": field.label }, buttons);
          controls.set(name, { el: wrap, read: () => [...picked] });
          return wrap;
        }
        const type = field.type === "money" ? "text" : field.type || "text";
        const el = h("input", {
          class: field.type === "money" ? "p-input p-money" : "p-input",
          type,
          id: `ps-f-${name}`,
          value: field.value ?? "",
          placeholder: field.placeholder ?? "",
          inputmode: field.type === "money" ? "decimal" : undefined,
          min: field.min,
          max: field.max,
          step: field.step,
        });
        controls.set(name, { el, read: () => el.value });
        return el;
      }

      function submit() {
        const raw = {};
        for (const [name, control] of controls) raw[name] = control.read();
        const result = convertValues(fields, raw);
        for (const [name, control] of controls) {
          const bad = result.missing.includes(name);
          const target = control.el.classList && control.el.classList.contains("ps-swatches") ? control.el : control.el;
          (target.querySelectorAll ? [target, ...target.querySelectorAll("button, input, textarea, select")] : [target]).forEach((el) =>
            el.classList.toggle("ps-bad", bad),
          );
        }
        if (!result.ok) {
          if (message) message.hidden = false;
          return;
        }
        close(result.values);
      }

      let message = null;
      if (opts.title) panel.appendChild(h("h2", { class: "p-title" }, opts.title));
      for (const field of fields) {
        const label = h("label", { class: "ps-field-label", for: `ps-f-${field.name}` }, field.label);
        if (field.type === "color" || field.type === "days") label.removeAttribute("for");
        panel.appendChild(h("div", { class: "ps-field" }, label, fieldControl(field)));
      }
      message = h("p", { class: "ps-sheet-msg", role: "alert", hidden: true }, "กรอกช่องที่จำเป็น");

      const buttons = h(
        "div",
        { class: "ps-sheet-buttons" },
        opts.danger ? h("button", { type: "button", class: "p-btn danger ps-danger", onclick: () => close({ __danger: true }) }, opts.danger.label || "ลบ") : null,
        h("button", { type: "button", class: "p-btn ghost", onclick: () => close(null) }, "ยกเลิก"),
        typeof opts.rows === "function" ? null : h("button", { type: "button", class: "p-btn primary", onclick: submit }, opts.submitLabel || "บันทึก"),
      );

      if (typeof opts.rows === "function") {
        const list = h("div", { class: "ps-quick-list" });
        for (const node of opts.rows(() => close(null))) list.appendChild(node);
        panel.appendChild(list);
      }
      panel.appendChild(message);
      panel.appendChild(buttons);
      back.appendChild(panel);
      back.addEventListener("click", (event) => {
        if (event.target === back) close(null);
      });
      document.addEventListener("keydown", onKey);
      document.body.appendChild(back);
      const first = panel.querySelector("input, textarea, select, button.ps-swatch, button.p-chip");
      if (first) first.focus({ preventScroll: true });
    });
  }

  function confirm(text) {
    return sheet({ title: text, submitLabel: "ตกลง" }).then((result) => Boolean(result && !result.__danger));
  }

  // ---- pages ----
  function pageHeader(feature, withBack) {
    return h(
      "div",
      { class: "ps-page-head" },
      withBack ? h("button", { type: "button", class: "p-icon-btn ps-back", "aria-label": "กลับ", onclick: () => go("#/plan") }, "‹") : null,
      art(feature ? feature.id : "tab-plan", feature ? feature.emoji : "🗂️", "ps-page-icon"),
      h("h1", { class: "p-title ps-page-title" }, feature ? feature.title : ""),
    );
  }

  function mountFeature(feature) {
    const body = h("div", { class: "ps-body" });
    const ctx = {
      store,
      h,
      clear,
      today: () => todayIso(),
      navigate: (hash) => go(hash),
      sheet,
      confirm,
      toast,
      subscribe: (fn) => {
        const off = store.subscribe(fn);
        track(off);
        return off;
      },
      collectDay,
      art,
      features,
      media,
      setChrome,
    };
    unmountFeature = feature.mount(body, ctx) || null;
    return body;
  }

  function collectDay(iso) {
    const out = [];
    for (const feature of features) {
      try {
        const items = feature.onDate(feature.normalize(store.get(feature.id)), iso);
        if (items && items.length) out.push({ id: feature.id, title: feature.title, emoji: feature.emoji, icon: feature.icon, items });
      } catch {
        /* a throwing feature is skipped */
      }
    }
    return out;
  }

  function uploadPill() {
    const summary = call("uploadSummary") || { total: 0, done: 0 };
    if (!summary.total) return null;
    return h(
      "button",
      { type: "button", class: "ps-pill", onclick: () => call("openUpload") },
      `กำลังอัปขึ้นอากาศ ${summary.done}/${summary.total} ไฟล์ · ดู`,
    );
  }

  // Owner's dogs greet on the plan page: Miso (left) and Sarang (right), local photo stickers.
  function petHero() {
    const hour = new Date().getHours();
    const hello = hour < 5 ? "ฝันดีนะจ๊ะ" : hour < 12 ? "อรุณสวัสดิ์จ้า" : hour < 17 ? "สวัสดีตอนบ่ายจ้า" : hour < 21 ? "สวัสดีตอนเย็นจ้า" : "ราตรีสวัสดิ์จ้า";
    const pic = Math.floor(Date.now() / 86400000) % 2 ? "pet-duo" : "pet-duo-hat";
    return h(
      "section",
      { class: "ps-pets", "aria-label": "มีโซ กับ ซาราง" },
      h("div", { class: "ps-pets-text" }, h("p", { class: "ps-pets-hello" }, hello), h("p", { class: "ps-pets-sub" }, h("span", {}, "มีโซกับซาราง"), " ", h("span", {}, "ชวนวางแผนวันนี้ 🐾"))),
      h(
        "div",
        { class: "ps-pets-pic" },
        h("img", { class: "ps-pets-img", src: `./planner/art/${pic}.webp`, alt: "มีโซ กับ ซาราง", decoding: "async" }),
        h("span", { class: "ps-pets-tag ps-pets-tag-l" }, "มีโซ"),
        h("span", { class: "ps-pets-tag ps-pets-tag-r" }, "ซาราง"),
      ),
    );
  }

  function renderPlan() {
    const page = h("div", { class: "ps-plan" });
    const pill = uploadPill();
    if (pill) page.appendChild(pill);
    page.appendChild(petHero());
    for (const group of planGroups(features)) {
      page.appendChild(
        h(
          "section",
          { class: "ps-group" },
          h("h2", { class: "ps-group-title" }, h("span", { class: "ps-leaf", "aria-hidden": "true" }), group.title),
          h(
            "div",
            { class: `ps-grid ps-grid-${group.key}` },
            group.cards.map((card) =>
              h(
                "button",
                {
                  type: "button",
                  class: "ps-card",
                  onclick: () => {
                    if (card.kind === "upload") {
                      call("openUpload");
                      if (card.id === "media") call("pickMedia");
                      else if (card.id === "files") call("pickFiles");
                    } else {
                      go(`#/f/${card.id}`);
                    }
                  },
                },
                art(card.art, card.emoji, "ps-card-icon"),
                h("span", { class: "ps-card-title" }, card.title),
              ),
            ),
          ),
        ),
      );
    }
    if (pill) {
      let current = pill;
      pillTimer = setInterval(() => {
        const fresh = uploadPill();
        if (fresh) {
          current.replaceWith(fresh);
          current = fresh;
        } else {
          current.remove();
        }
      }, 1000);
    }
    return page;
  }

  function renderFeature(route) {
    const feature = featureById(route.id) || features.find((f) => f.id === route.id);
    if (!feature) return renderPlan();
    return h("div", { class: "ps-feature" }, pageHeader(feature, true), mountFeature(feature));
  }

  function renderTab(key) {
    const feature = featureById(key) || features.find((f) => f.id === key);
    if (!feature) return renderPlan();
    return h("div", { class: "ps-feature" }, pageHeader(feature, false), mountFeature(feature));
  }

  async function backupJson() {
    const data = store.exportAll();
    data.media = await media.exportMany(backupMediaRefs(data.sections));
    return JSON.stringify(data, null, 2);
  }

  async function downloadBackup() {
    const name = backupFileName(todayIso());
    const json = await backupJson();
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = h("a", { href: url, download: name, hidden: true });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // Silent automatic backup: at most one run at a time; a failure changes nothing (retried next open).
  let autoRunning = false;
  async function autoBackupIfDue() {
    if (autoRunning) return false;
    const storage = accountStorage();
    const account = readAccount(storage);
    if (!autoBackupDue(account, Date.now())) return false;
    if (typeof hooks.backupToDrive !== "function") return false;
    autoRunning = true;
    try {
      const json = await backupJson();
      const file = new File([json], backupName(todayIso()), { type: "application/json" });
      await hooks.backupToDrive(file, () => {});
      const now = Date.now();
      const current = readAccount(storage);
      writeAccount(storage, { ...current, lastAutoAt: now, lastBackupAt: now, lastBackupWhere: "drive" });
      return true;
    } catch {
      return false;
    } finally {
      autoRunning = false;
    }
  }

  function renderAccountPage() {
    return renderAccount({
      h,
      store,
      art,
      toast,
      sheet,
      confirm,
      go,
      call,
      backupJson,
      downloadBackup,
      restoreBackup,
      storage: accountStorage(),
    });
  }

  function restoreBackup() {
    const input = h("input", { type: "file", accept: "application/json,.json", hidden: true });
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      try {
        if (file.size > MAX_BACKUP_BYTES) throw new Error("too-big");
        const parsed = JSON.parse(await file.text());
        if (!(await confirm("แทนที่ข้อมูลแพลนเนอร์ทั้งหมดด้วยไฟล์นี้?"))) return;
        store.importAll(parsed);
        if (parsed.media && typeof parsed.media === "object" && !Array.isArray(parsed.media)) {
          await media.importMany(parsed.media);
        }
        toast("กู้คืนแล้ว");
      } catch {
        toast("ไฟล์นี้ไม่ใช่ไฟล์สำรองของแอพ");
      }
    });
    document.body.appendChild(input);
    input.click();
  }

  async function uploadBackup() {
    const name = backupFileName(todayIso());
    const json = await backupJson();
    const file = new File([json], name, { type: "application/json" });
    call("queueFiles", [file]);
    call("openUpload");
    toast("เพิ่มไฟล์สำรองแล้ว กด ส่งเลย ได้เลย");
  }

  function menuRow(icon, label, sub, onclick, danger) {
    const [artName, emoji] = icon;
    const row = h(
      "button",
      { type: "button", class: `ps-menu-row${danger ? " ps-danger-row" : ""}`, onclick },
      art(artName, emoji, "ps-menu-emoji"),
      h("span", { class: "p-grow ps-menu-text" }, h("span", { class: "ps-menu-label" }, label), h("span", { class: "p-sub" }, sub)),
      h("span", { class: "ps-menu-arrow", "aria-hidden": "true" }, "›"),
    );
    return row;
  }

  function profileRow() {
    const profile = normalizeProfile(store.get(PROFILE_SECTION));
    const icon = profile.avatar
      ? h("img", { class: "ac-row-avatar", src: profile.avatar, alt: "" })
      : h("span", { class: "ac-row-avatar ac-row-avatar-empty", "aria-hidden": "true" }, personIcon("ac-row-avatar-icon"));
    return h(
      "button",
      { type: "button", class: "ps-menu-row ac-profile-row", onclick: () => go("#/account") },
      icon,
      h("span", { class: "p-grow ps-menu-text" }, h("span", { class: "ps-menu-label" }, profile.name || "ยังไม่ได้ตั้งชื่อ"), h("span", { class: "p-sub" }, "บัญชีผู้ใช้งาน")),
      h("span", { class: "ps-menu-arrow", "aria-hidden": "true" }, "›"),
    );
  }

  function renderMenu() {
    return h(
      "div",
      { class: "ps-menu" },
      h("h1", { class: "p-title ps-menu-title" }, "เมนู"),
      profileRow(),
      menuRow(["menu-backup", "📥"], "สำรองข้อมูลแพลนเนอร์", "ดาวน์โหลดเป็นไฟล์ .json", downloadBackup),
      menuRow(["menu-cloud", "☁️"], "สำรองขึ้นอากาศ", "ส่งไฟล์สำรองเข้า Google Drive", uploadBackup),
      menuRow(["menu-restore", "📂"], "กู้คืนจากไฟล์", "เลือกไฟล์ .json สำรอง", restoreBackup),
      menuRow(["up-files", "⬆️"], "อัปไฟล์ขึ้นอากาศ", "ส่งรูปและไฟล์เข้า Google Drive", () => call("openUpload")),
      menuRow(["up-browse", "🗂️"], "ดูไฟล์บนอากาศ", "รายการไฟล์ที่ส่งไปแล้ว", () => call("openFiles")),
      menuRow(["menu-clear", "🗑️"], "ล้างข้อมูลแพลนเนอร์", "ลบทุกอย่างในเครื่องนี้", async () => {
        if (!(await confirm("ลบข้อมูลแพลนเนอร์ทั้งหมดในเครื่องนี้?"))) return;
        if (!(await confirm("แน่ใจนะ? ถ้าไม่มีไฟล์สำรองจะกู้คืนไม่ได้"))) return;
        store.clearAll();
        await media.clear();
        toast("ล้างแล้ว");
      }, true),
      h("p", { class: "p-sub ps-menu-foot" }, "ข้อมูลแพลนเนอร์เก็บในเครื่องนี้เท่านั้น สำรองไว้กันหาย"),
    );
  }

  // ---- tab bar ----
  const TABS = [
    { key: "calendar", label: "ปฏิทิน", art: "tab-calendar", emoji: "📅", hash: "#/calendar" },
    { key: "plan", label: "แพลน", art: "tab-plan", emoji: "🗂️", hash: "#/plan" },
    { key: "add", label: "เพิ่ม", plus: true },
    { key: "notes", label: "โน้ตด่วน", art: "tab-notes", emoji: "📝", hash: "#/notes" },
    { key: "menu", label: "เมนู", art: "tab-menu", emoji: "☰", hash: "#/menu" },
  ];

  function openQuick() {
    sheet({
      title: "เพิ่ม",
      fields: [],
      rows: (close) =>
        quickActions(features).map((action) => {
          if (action.kind === "upload") {
            return h(
              "button",
              {
                type: "button",
                class: "ps-quick-row",
                onclick: () => {
                  close(null);
                  call("openUpload");
                  call("pickMedia");
                },
              },
              art("up-media", "📷", "ps-quick-icon"),
              h("span", "p-grow", action.label),
            );
          }
          const feature = features.find((f) => f.id === action.featureId);
          const entry = feature && feature.quick && feature.quick[action.index];
          return h(
            "button",
            {
              type: "button",
              class: "ps-quick-row",
              onclick: () => {
                close(null);
                go(`#/f/${action.featureId}`);
                if (entry && typeof entry.run === "function") {
                  Promise.resolve().then(() => {
                    const ctx = {
                      store,
                      h,
                      clear,
                      today: () => todayIso(),
                      navigate: go,
                      sheet,
                      confirm,
                      toast,
                      subscribe: (fn) => store.subscribe(fn),
                      collectDay,
                      art,
                      features,
                      media,
                      setChrome,
                    };
                    entry.run(ctx);
                  });
                }
              },
            },
            art(feature ? feature.id : "tab-plan", feature ? feature.emoji : "🗂️", "ps-quick-icon"),
            h("span", "p-grow", action.label),
          );
        }),
    });
  }

  function fillTabbar() {
    clear(tabbar);
    for (const tab of TABS) {
      const button = h(
        "button",
        {
          type: "button",
          class: tab.plus ? "ps-tab ps-tab-plus" : "ps-tab",
          "aria-label": tab.plus ? "เพิ่ม" : tab.label,
          dataset: { tab: tab.key },
          onclick: () => {
            if (tab.plus) openQuick();
            else go(tab.hash);
          },
        },
      );
      if (tab.plus) button.appendChild(h("span", { class: "ps-plus-mark", "aria-hidden": "true" }, "+"));
      else {
        button.appendChild(h("span", { class: "ps-tab-icon" }, art(tab.art, tab.emoji, "ps-tab-art")));
        button.appendChild(h("span", { class: "ps-tab-label" }, tab.label));
      }
      tabbar.appendChild(button);
    }
  }

  function setActive(route) {
    const active =
      route.name === "calendar"
        ? "calendar"
        : route.name === "notes"
          ? "notes"
          : route.name === "menu" || route.name === "account"
            ? "menu"
            : route.name === "plan" || route.name === "feature"
              ? "plan"
              : null;
    for (const button of tabbar.querySelectorAll(".ps-tab")) {
      const on = button.dataset.tab === active;
      button.classList.toggle("on", on);
      if (on) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }

  fillTabbar();

  return {
    render(route) {
      unmount();
      clear(root);
      window.scrollTo(0, 0);
      root.hidden = false;
      let page;
      if (route.name === "plan") page = renderPlan();
      else if (route.name === "feature") page = renderFeature(route);
      else if (route.name === "calendar") page = renderTab("events");
      else if (route.name === "notes") page = renderTab("notes");
      else if (route.name === "menu") page = renderMenu();
      else if (route.name === "account") page = renderAccountPage();
      else page = h("div");
      root.appendChild(page);
      setActive(route);
    },
    hide() {
      unmount();
      clear(root);
      root.hidden = true;
    },
    setActive,
    autoBackupIfDue,
  };
}
