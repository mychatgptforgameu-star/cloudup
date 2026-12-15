// planner/account.js — "บัญชีผู้ใช้งาน" page: device id, profile (name + avatar), backups, auto-backup switch.
// Pure exports are DOM-free and safe in node tests; renderAccount/avatarDataUrl need a browser.
import { h as domH } from "./dom.js";
import { todayIso, thaiDate } from "./util.js";

export const ACCOUNT_KEY = "cloudup.account.v1";
export const PROFILE_SECTION = "profile";
export const DEVICE_RE = /^[a-f0-9]{32}$/;
export const AUTO_BACKUP_EVERY_MS = 86400000;
export const PROFILE_NAME_MAX = 40;
export const AVATAR_MAX_CHARS = 80000;
export const AVATAR_SIZE = 256;

// ---- pure model ----------------------------------------------------------

function defaultRandomBytes() {
  const bytes = new Uint8Array(16);
  const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

function makeDeviceId(randomBytes = defaultRandomBytes) {
  let bytes = null;
  try {
    bytes = typeof randomBytes === "function" ? randomBytes() : null;
  } catch {
    bytes = null;
  }
  if (!bytes || typeof bytes.length !== "number" || bytes.length < 16) bytes = defaultRandomBytes();
  let out = "";
  for (let i = 0; i < 16; i += 1) out += (Number(bytes[i]) & 255).toString(16).padStart(2, "0");
  return out;
}

function normalizeAccount(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const deviceId = typeof src.deviceId === "string" && DEVICE_RE.test(src.deviceId) ? src.deviceId : "";
  const autoBackup = src.autoBackup === true;
  const lastBackupAt = typeof src.lastBackupAt === "number" && Number.isFinite(src.lastBackupAt) && src.lastBackupAt > 0 ? src.lastBackupAt : null;
  const lastAutoAt = typeof src.lastAutoAt === "number" && Number.isFinite(src.lastAutoAt) && src.lastAutoAt > 0 ? src.lastAutoAt : null;
  const lastBackupWhere = src.lastBackupWhere === "drive" || src.lastBackupWhere === "file" ? src.lastBackupWhere : null;
  return { deviceId, autoBackup, lastBackupAt, lastBackupWhere, lastAutoAt };
}

// Read the account settings; creates and saves a deviceId on first read.
// Bad JSON or a throwing storage gives the defaults; never throws.
export function readAccount(storage, randomBytes = defaultRandomBytes) {
  let raw = null;
  try {
    raw = storage && typeof storage.getItem === "function" ? storage.getItem(ACCOUNT_KEY) : null;
  } catch {
    raw = null;
  }
  let parsed = null;
  if (typeof raw === "string" && raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const valid = Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed);
  const account = normalizeAccount(valid ? parsed : null);
  let dirty = !valid || typeof raw !== "string";
  if (!account.deviceId) {
    account.deviceId = makeDeviceId(randomBytes);
    dirty = true;
  }
  const serialized = JSON.stringify(account);
  if (dirty || JSON.stringify(parsed) !== serialized) writeAccount(storage, account);
  return account;
}

// Save the account settings; returns the normalized account that was saved. Never throws.
export function writeAccount(storage, account) {
  const next = normalizeAccount(account);
  if (!next.deviceId) next.deviceId = makeDeviceId();
  try {
    if (storage && typeof storage.setItem === "function") storage.setItem(ACCOUNT_KEY, JSON.stringify(next));
  } catch {
    /* storage may be blocked (private mode) */
  }
  return next;
}

// Auto backup is due when the switch is on and the last automatic run is missing or a full day old.
export function autoBackupDue(account, nowMs = Date.now()) {
  if (!account || account.autoBackup !== true) return false;
  const now = Number(nowMs);
  if (!Number.isFinite(now)) return false;
  const last = account.lastAutoAt;
  if (last === null || last === undefined) return true;
  const lastMs = Number(last);
  if (!Number.isFinite(lastMs) || lastMs <= 0) return true;
  return now - lastMs >= AUTO_BACKUP_EVERY_MS;
}

// "ยังไม่เคยสำรอง" or "สำรองล่าสุด <thai date> <HH:MM> · Google Drive|ไฟล์" (phone local time).
export function lastLine(account, now = new Date()) {
  const at = account && typeof account.lastBackupAt === "number" && Number.isFinite(account.lastBackupAt) && account.lastBackupAt > 0 ? account.lastBackupAt : null;
  if (at === null) return "ยังไม่เคยสำรอง";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "ยังไม่เคยสำรอง";
  const iso = todayIso(d);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const where = account.lastBackupWhere === "drive" ? "Google Drive" : "ไฟล์";
  void now;
  return `สำรองล่าสุด ${thaiDate(iso, false)} ${hh}:${mm} · ${where}`;
}

export function modeLabel(account) {
  return account && account.autoBackup === true ? "ในเครื่อง + สำรองอัตโนมัติ" : "โหมดใช้งานในเครื่อง";
}

export function modeInfo(account) {
  return account && account.autoBackup === true
    ? "ข้อมูลเก็บในเครื่องนี้ และสำรองขึ้น Google Drive อัตโนมัติวันละครั้งเมื่อเปิดแอป"
    : "ตอนนี้แอปทำงานแบบเก็บข้อมูลในเครื่อง ข้อมูลจะถูกบันทึกและใช้งานบนอุปกรณ์นี้เท่านั้น";
}

// Profile = {name: trimmed string ≤ 40 chars, avatar: "data:image/..." string ≤ 80 000 chars or null}.
export function normalizeProfile(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const name = typeof src.name === "string" ? src.name.trim().slice(0, PROFILE_NAME_MAX).trim() : "";
  const avatar = typeof src.avatar === "string" && src.avatar.startsWith("data:image/") && src.avatar.length <= AVATAR_MAX_CHARS ? src.avatar : null;
  return { name, avatar };
}

export function backupName(iso) {
  return `cloudup-backup-${String(iso)}.json`;
}

// ---- avatar (browser only) -----------------------------------------------

async function loadImageSource(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      /* fall back to <img> */
    }
  }
  if (typeof Image === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("avatar-failed"));
        img.src = url;
      });
      img.__acUrl = url;
      return img;
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }
  throw new Error("avatar-failed");
}

// Centre-square crop to 256x256 JPEG; quality 0.85 stepping down by 0.1 to 0.45 until the data URL is ≤ 80 000 chars.
export async function avatarDataUrl(file) {
  const source = await loadImageSource(file);
  try {
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!width || !height) throw new Error("avatar-failed");
    const side = Math.min(width, height);
    const sx = Math.floor((width - side) / 2);
    const sy = Math.floor((height - side) / 2);
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("avatar-failed");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    g.drawImage(source, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    for (let step = 0; step <= 4; step += 1) {
      const quality = Math.round((0.85 - step * 0.1) * 100) / 100;
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/") && url.length <= AVATAR_MAX_CHARS) return url;
    }
    throw new Error("avatar-too-big");
  } finally {
    if (source && typeof source.close === "function") source.close();
    if (source && source.__acUrl) URL.revokeObjectURL(source.__acUrl);
  }
}

// ---- inline SVG icons ----------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";
let iconSeq = 0;

function svg(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      el.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of children) if (child) el.appendChild(child);
  return el;
}

function iconSvg(cls, ...children) {
  return svg("svg", { viewBox: "0 0 24 24", class: cls, "aria-hidden": "true", focusable: "false" }, ...children);
}

const stroke = (d, width = 1.8) => svg("path", { d, fill: "none", stroke: "currentColor", "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });

export function personIcon(cls = "ac-icon") {
  return iconSvg(cls, svg("circle", { cx: 12, cy: 8.2, r: 3.6, fill: "none", stroke: "currentColor", "stroke-width": 1.8 }), stroke("M4.8 19.8c.6-3.6 3.5-5.6 7.2-5.6s6.6 2 7.2 5.6"));
}

function pencilIcon(cls = "ac-icon") {
  return iconSvg(cls, svg("path", { d: "M4.5 19.5v-2.6L14.4 7l2.6 2.6L7.1 19.5H4.5Zm10.3-13 1.4-1.4 2.7 2.7-1.4 1.4-2.7-2.7Z", fill: "currentColor" }));
}

function phoneIcon(cls = "ac-icon") {
  return iconSvg(
    cls,
    svg("rect", { x: 7, y: 2.5, width: 10, height: 19, rx: 2.2, fill: "none", stroke: "currentColor", "stroke-width": 1.8 }),
    svg("line", { x1: 10.5, y1: 18.2, x2: 13.5, y2: 18.2, stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round" }),
  );
}

function cloudUpIcon(cls = "ac-icon") {
  return iconSvg(
    cls,
    stroke("M7.2 18.5h9.6a4 4 0 0 0 .6-7.95 5.6 5.6 0 0 0-10.8-1.3A4.6 4.6 0 0 0 7.2 18.5Z"),
    stroke("M12 16.2v-4.6M9.9 13.6 12 11.4l2.1 2.2"),
  );
}

function syncIcon(cls = "ac-icon") {
  return iconSvg(cls, stroke("M19.5 12a7.5 7.5 0 0 0-13.2-4.8"), stroke("M6.2 3.6v3.8h3.8"), stroke("M4.5 12a7.5 7.5 0 0 0 13.2 4.8"), stroke("M17.8 20.4v-3.8h-3.8"));
}

function infoIcon(cls = "ac-icon") {
  return iconSvg(
    cls,
    svg("circle", { cx: 12, cy: 12, r: 9, fill: "none", stroke: "currentColor", "stroke-width": 1.8 }),
    svg("line", { x1: 12, y1: 11, x2: 12, y2: 16.4, stroke: "currentColor", "stroke-width": 1.9, "stroke-linecap": "round" }),
    svg("circle", { cx: 12, cy: 7.8, r: 1.15, fill: "currentColor" }),
  );
}

function checkIcon(cls = "ac-icon") {
  return iconSvg(cls, stroke("M5 12.6l4.5 4.5L19 7.4", 2.6));
}

function minusIcon(cls = "ac-icon") {
  return iconSvg(cls, stroke("M6.5 12h11", 2.8));
}

function driveIcon(cls = "ac-icon") {
  return iconSvg(
    cls,
    svg("polygon", { points: "12,2 1.5,21 6.3,18.5 12,8", fill: "#4285f4" }),
    svg("polygon", { points: "12,2 22.5,21 17.7,18.5 12,8", fill: "#fbbc04" }),
    svg("polygon", { points: "1.5,21 22.5,21 17.7,18.5 6.3,18.5", fill: "#34a853" }),
  );
}

function icloudIcon(cls = "ac-icon") {
  iconSeq += 1;
  const id = `ac-icloud-grad-${iconSeq}`;
  return iconSvg(
    cls,
    svg(
      "defs",
      null,
      svg("linearGradient", { id, x1: "0", y1: "0", x2: "0", y2: "1" }, svg("stop", { offset: "0", "stop-color": "#5ac8fa" }), svg("stop", { offset: "1", "stop-color": "#1a7ff0" })),
    ),
    svg("path", { d: "M7.4 19h9.2a4.3 4.3 0 0 0 .6-8.55 6 6 0 0 0-11.5-1.4A5 5 0 0 0 7.4 19Z", fill: `url(#${id})` }),
  );
}

// ---- page ----------------------------------------------------------------

function downloadFile(h, file) {
  const url = URL.createObjectURL(file);
  const link = h("a", { href: url, download: file.name, hidden: true });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function renderAccount(ctx) {
  const h = ctx.h || domH;
  const { store, toast, sheet, go, call, backupJson, restoreBackup } = ctx;
  const storage = ctx.storage;
  let page = null;

  function refresh() {
    const fresh = build();
    if (page && page.parentNode) page.parentNode.replaceChild(fresh, page);
    page = fresh;
  }

  function build() {
    const account = readAccount(storage);
    const profile = normalizeProfile(store.get(PROFILE_SECTION));
    const shownName = profile.name || "ยังไม่ได้ตั้งชื่อ";

    // --- header ---
    const head = h(
      "div",
      { class: "ac-head" },
      h("button", { type: "button", class: "ac-back", "aria-label": "กลับ", onclick: () => go("#/menu") }, "←"),
      h("h1", { class: "ac-title" }, "บัญชีผู้ใช้งาน"),
    );

    // --- profile card ---
    const avatarInput = h("input", { type: "file", accept: "image/*", hidden: true });
    const avatarFace = profile.avatar
      ? h("img", { class: "ac-avatar-img", src: profile.avatar, alt: "" })
      : personIcon("ac-avatar-icon");
    const avatarBtn = h(
      "button",
      { type: "button", class: "ac-avatar-btn", "aria-label": "เปลี่ยนรูปโปรไฟล์", onclick: () => avatarInput.click() },
      avatarFace,
      h("span", { class: "ac-avatar-badge", "aria-hidden": "true" }, pencilIcon("ac-avatar-badge-icon")),
    );
    avatarInput.addEventListener("change", async () => {
      const file = avatarInput.files && avatarInput.files[0];
      avatarInput.value = "";
      if (!file) return;
      try {
        const url = await avatarDataUrl(file);
        const current = normalizeProfile(store.get(PROFILE_SECTION));
        store.set(PROFILE_SECTION, { name: current.name, avatar: url });
        toast("บันทึกรูปโปรไฟล์แล้ว");
        refresh();
      } catch {
        toast("รูปนี้ใช้ไม่ได้ ลองเลือกรูปอื่น");
      }
    });

    async function editName() {
      const current = normalizeProfile(store.get(PROFILE_SECTION));
      const result = await sheet({
        title: "ตั้งชื่อ",
        fields: [{ name: "name", label: "ชื่อ", type: "text", value: current.name, placeholder: "ชื่อของคุณ" }],
        submitLabel: "บันทึก",
      });
      if (!result || result.__danger) return;
      const raw = result.name === undefined || result.name === null ? "" : String(result.name);
      const next = raw.trim().slice(0, PROFILE_NAME_MAX).trim();
      const fresh = normalizeProfile(store.get(PROFILE_SECTION));
      store.set(PROFILE_SECTION, { name: next, avatar: fresh.avatar });
      if (next) call("profileNameChanged", next);
      refresh();
    }

    const nameBtn = h(
      "button",
      { type: "button", class: "ac-name-btn", onclick: () => editName() },
      h("span", { class: "ac-name" }, shownName),
      pencilIcon("ac-name-edit"),
    );
    const profileCard = h("section", { class: "ac-card ac-profile" }, avatarBtn, avatarInput, nameBtn);

    // --- mode card ---
    const modeValue = h("strong", { class: "ac-mode-value" }, modeLabel(account));
    const infoText = h("span", { class: "ac-info-text" }, modeInfo(account));
    const modeRow = h("div", { class: "ac-mode-row" }, h("span", { class: "ac-mode-label" }, "โหมดที่กำลังใช้งาน"), modeValue);
    const infoBox = h("div", { class: "ac-info" }, infoIcon("ac-info-icon"), infoText);

    const localRow = h(
      "button",
      { type: "button", class: "ac-row ac-row-local", onclick: () => toast("ข้อมูลเก็บในเครื่องนี้เสมอ") },
      h("span", { class: "ac-tile ac-tile-local", "aria-hidden": "true" }, phoneIcon("ac-icon")),
      h("span", { class: "ac-row-text" }, h("span", { class: "ac-row-title" }, "โหมดในเครื่อง"), h("span", { class: "ac-row-sub" }, "ข้อมูลถูกเก็บไว้บนเครื่องนี้")),
      h("span", { class: "ac-status ac-status-yes", "aria-hidden": "true" }, checkIcon("ac-status-icon")),
    );

    const panel = h("div", { class: "ac-panel", id: "ac-panel" });
    const backupStatus = account.lastBackupAt
      ? h("span", { class: "ac-status ac-status-yes", "aria-hidden": "true" }, checkIcon("ac-status-icon"))
      : h("span", { class: "ac-status ac-status-no", "aria-hidden": "true" }, minusIcon("ac-status-icon"));
    const backupRow = h(
      "button",
      { type: "button", class: "ac-row ac-row-backup", "aria-expanded": "true", "aria-controls": "ac-panel" },
      h("span", { class: "ac-tile ac-tile-cloud", "aria-hidden": "true" }, cloudUpIcon("ac-icon")),
      h(
        "span",
        { class: "ac-row-text" },
        h("span", { class: "ac-row-title" }, "สำรองข้อมูล"),
        h("span", { class: "ac-row-sub" }, "สำรองข้อมูลทั้งหมดไปยังพื้นที่ส่วนตัวของคุณ"),
        h("span", { class: "ac-last" }, lastLine(account)),
      ),
      backupStatus,
    );
    let panelOpen = true;
    backupRow.addEventListener("click", () => {
      panelOpen = !panelOpen;
      panel.hidden = !panelOpen;
      backupRow.setAttribute("aria-expanded", String(panelOpen));
    });

    // --- backup panel: two pill buttons side by side ---
    const driveLabel = h("span", { class: "ac-pill-text" }, "สำรอง Google Drive");
    const driveBtn = h("button", { type: "button", class: "ac-pill ac-pill-drive" }, driveIcon("ac-pill-icon"), driveLabel);

    driveBtn.addEventListener("click", async () => {
      if (driveBtn.disabled) return;
      driveBtn.disabled = true;
      driveLabel.textContent = "กำลังสำรอง… 0%";
      const onProgress = (loaded, total) => {
        const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((loaded / total) * 100))) : 0;
        driveLabel.textContent = `กำลังสำรอง… ${pct}%`;
      };
      try {
        let json;
        try {
          json = await backupJson();
        } catch {
          throw new Error("backup-failed");
        }
        const file = new File([json], backupName(todayIso()), { type: "application/json" });
        const pending = call("backupToDrive", file, onProgress);
        if (!pending || typeof pending.then !== "function") throw new Error("no-server");
        await pending;
        const now = Date.now();
        const current = readAccount(storage);
        writeAccount(storage, { ...current, lastBackupAt: now, lastBackupWhere: "drive" });
        toast("สำรองขึ้น Google Drive แล้ว");
        refresh();
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (msg === "no-server") toast("ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์");
        else toast("สำรองไม่สำเร็จ ลองใหม่อีกครั้ง");
        driveBtn.disabled = false;
        driveLabel.textContent = "สำรอง Google Drive";
      }
    });

    const icloudLabel = h("span", { class: "ac-pill-text" }, "สำรอง iCloud");
    const icloudBtn = h("button", { type: "button", class: "ac-pill ac-pill-icloud" }, icloudIcon("ac-pill-icon"), icloudLabel);
    let keptFile = null;
    let icloudBusy = false;

    const canShareFiles = (file) => {
      try {
        return typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
      } catch {
        return false;
      }
    };

    const markFileBackup = () => {
      const now = Date.now();
      const current = readAccount(storage);
      writeAccount(storage, { ...current, lastBackupAt: now, lastBackupWhere: "file" });
    };

    async function shareFile(file) {
      toast("เลือก บันทึกไปยังไฟล์ แล้วเลือก iCloud Drive");
      try {
        await navigator.share({ files: [file], title: "ไฟล์สำรอง CloudUp" });
        keptFile = null;
        icloudLabel.textContent = "สำรอง iCloud";
        markFileBackup();
        refresh();
      } catch (err) {
        const name = err && err.name;
        if (name === "AbortError") {
          keptFile = null;
          icloudLabel.textContent = "สำรอง iCloud";
          return;
        }
        if (name === "NotAllowedError") {
          keptFile = file;
          icloudLabel.textContent = "แตะอีกครั้งเพื่อบันทึก";
          return;
        }
        keptFile = null;
        icloudLabel.textContent = "สำรอง iCloud";
        toast("สำรองไม่สำเร็จ ลองใหม่อีกครั้ง");
      }
    }

    icloudBtn.addEventListener("click", async () => {
      // Second tap after the first gesture expired: share the kept file synchronously, in the gesture.
      if (keptFile) {
        const file = keptFile;
        shareFile(file);
        return;
      }
      if (icloudBusy) return;
      icloudBusy = true;
      try {
        let json;
        try {
          json = await backupJson();
        } catch {
          toast("สำรองไม่สำเร็จ ลองใหม่อีกครั้ง");
          return;
        }
        const file = new File([json], backupName(todayIso()), { type: "application/json" });
        if (canShareFiles(file)) {
          keptFile = file;
          await shareFile(file);
          return;
        }
        downloadFile(h, file);
        markFileBackup();
        toast("ดาวน์โหลดแล้ว ย้ายเข้า iCloud Drive ได้ในแอปไฟล์");
        refresh();
      } finally {
        icloudBusy = false;
      }
    });

    const pills = h("div", { class: "ac-pills" }, driveBtn, icloudBtn);

    // --- auto-backup card with iOS-style switch ---
    const autoSwitch = h("button", {
      type: "button",
      class: "ac-switch",
      role: "switch",
      "aria-checked": String(account.autoBackup === true),
      "aria-label": "สำรองอัตโนมัติ",
    });
    autoSwitch.addEventListener("click", () => {
      const current = readAccount(storage);
      const next = !current.autoBackup;
      const saved = writeAccount(storage, { ...current, autoBackup: next });
      autoSwitch.setAttribute("aria-checked", String(saved.autoBackup === true));
      modeValue.textContent = modeLabel(saved);
      infoText.textContent = modeInfo(saved);
      if (next) {
        toast("เปิดสำรองอัตโนมัติแล้ว");
        const pending = call("autoBackupIfDue");
        if (pending && typeof pending.then === "function") {
          pending.then(
            (ran) => {
              if (ran && page && page.isConnected) refresh();
            },
            () => {},
          );
        }
      } else {
        toast("ปิดสำรองอัตโนมัติแล้ว");
      }
    });
    const autoCard = h(
      "div",
      { class: "ac-auto" },
      h("span", { class: "ac-tile ac-tile-sync", "aria-hidden": "true" }, syncIcon("ac-icon")),
      h("span", { class: "ac-auto-text" }, h("span", { class: "ac-auto-title" }, "สำรองอัตโนมัติ"), h("span", { class: "ac-row-sub" }, "ทุก 1 วัน • เก็บล่าสุด 10 ไฟล์")),
      autoSwitch,
    );

    panel.appendChild(pills);
    panel.appendChild(autoCard);

    const modeCard = h("section", { class: "ac-card ac-mode" }, modeRow, infoBox, h("div", { class: "ac-rows" }, localRow, backupRow, panel));

    // --- restore + note (under the panel) ---
    const restoreBtn = h("button", { type: "button", class: "p-btn ghost ac-restore", onclick: () => restoreBackup() }, "กู้คืนจากไฟล์สำรอง");
    const note = h("p", { class: "p-sub ac-note" }, "ไฟล์สำรองบน Drive อยู่ใน ดูไฟล์บนอากาศ › สำรองข้อมูล ดาวน์โหลดแล้วกด กู้คืนจากไฟล์สำรอง");

    return h("div", { class: "ac-page" }, head, profileCard, modeCard, restoreBtn, note);
  }

  page = build();
  return page;
}
