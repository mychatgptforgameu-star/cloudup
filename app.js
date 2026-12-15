// app.js — UI, queue (4 at a time) and progress.
// No login: every upload asks the Apps Script server for a session, then the
// browser PUTs the bytes straight to Google. All network work goes through
// uploader.js / server.js with an injected fetch: the real one in production,
// mock.js's in-memory one under `?mock=1`.

import { CHUNK_SIZE, UPLOAD_ENDPOINT, ENDPOINT_PLACEHOLDER } from "./config.js";
import { fileKey, appPropertiesFor } from "./drive.js";
import { uploadFile } from "./uploader.js";
import { startUpload, startBackup, login, listFolder, fetchThumbs, getLink, trashFile, searchFiles, renameFiles } from "./server.js";
import { resumeKey, fingerprint, readLedger, saveEntry, dropEntry, findMatch } from "./resume.js";
import { createBrowser, errorText, formatSize as browseSize, fileKind, viewItems, filterItems, tidyNames } from "./browse.js";
import { createStore } from "./planner/store.js";
import { FEATURES } from "./planner/registry.js";
import { createPlanner, parseRoute } from "./planner/shell.js";
import { readAccount, normalizeProfile, PROFILE_SECTION } from "./planner/account.js";

const DONE_KEY = "cloudup.done";
const SENDER_KEY = "cloudup.sender";
const MOCK_ENDPOINT = "https://script.google.com/macros/s/MOCK/exec";
const MAX_CONCURRENT = 4;
const MOCK = /(?:^|[?&])mock=1(?:&|$)/.test(window.location.search);

const state = {
  endpoint: "",
  fetchFn: null,
  files: [],
  active: 0,
  pumping: false,
  paused: false,
  doneCount: 0,
  wakeLock: null,
  fileSeq: 0,
};

const $ = (id) => document.getElementById(id);

// Upload fetches get an AbortController each, so a page that comes back to the
// foreground (or a network that returns) can drop every stalled request at once
// and let uploader.js resync at the server's offset. Files-screen fetches use
// state.fetchFn directly and are never aborted here.
const uploads = new Set();
const usedResumeKeys = new Set();

const els = {
  notice: $("notice"),
  mainScreen: $("main-screen"),
  senderInput: $("sender-input"),
  mediaInput: $("media-input"),
  fileInput: $("file-input"),
  pickMedia: $("pick-media"),
  pickFiles: $("pick-files"),
  fileList: $("file-list"),
  empty: $("empty"),
  totalBar: $("total-bar"),
  totalText: $("total-text"),
  startBtn: $("start-btn"),
  retryBtn: $("retry-btn"),
  statusLine: $("status-line"),
  openFiles: $("open-files"),
  filesScreen: $("files-screen"),
  filesBack: $("files-back"),
  filesLogoutTop: $("files-logout-top"),
  filesPath: $("files-path"),
  filesTools: $("files-tools"),
  filesSearchForm: $("files-search-form"),
  filesSearch: $("files-search"),
  filesOrganise: $("files-organise"),
  filesOrganisePanel: $("files-organise-panel"),
  filesTidy: $("files-tidy"),
  filesLogin: $("files-login"),
  filesPass: $("files-pass"),
  filesLoginBtn: $("files-login-btn"),
  filesError: $("files-error"),
  filesHint: $("files-hint"),
  filesStatus: $("files-status"),
  filesUndo: $("files-undo"),
  filesEmpty: $("files-empty"),
  filesList: $("files-list"),
  filesMore: $("files-more"),
  filesLogout: $("files-logout"),
  preview: $("preview"),
  previewImg: $("preview-img"),
  previewMsg: $("preview-msg"),
  previewClose: $("preview-close"),
};

const STATUS_TEXT = {
  pending: "รอ",
  uploading: "กำลังอัป",
  done: "✓",
  skipped: "✓",
  failed: "ไม่สำเร็จ",
};

function setState(name) {
  document.body.dataset.state = name;
}

function formatSize(bytes) {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  const kb = bytes / 1024;
  return kb >= 1 ? `${Math.round(kb)} KB` : `${bytes} B`;
}

// --- abortable upload fetch ----------------------------------------------
// Watchdog (owner 12-14: upload hung at 92%): a request that stops moving is
// dropped as a TimeoutError, which uploader.js counts as a failure, backs off
// and resyncs; so one stalled phone connection can never hang the queue.
const STALL_MS = 30000; // chunk body: no bytes sent for this long
const REPLY_MS = 60000; // body sent (or no body): no answer for this long
const START_MS = 45000; // Apps Script "start" call
const START_TRIES = 3;

function timeoutError(what) {
  const err = new Error(`${what} timed out`);
  err.name = "TimeoutError";
  return err;
}

// fetch with a deadline; `controller` may also be aborted from outside.
function timedFetch(url, options, controller, ms) {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  return Promise.resolve()
    .then(() => state.fetchFn(url, { ...options, signal: controller.signal }))
    .catch((err) => {
      throw timedOut ? timeoutError("request") : err;
    })
    .finally(() => clearTimeout(timer));
}

// Chunk PUT over XHR: real upload progress (the bar moves inside a 16 MB
// chunk) and a stall watchdog. Resolves to a fetch-like Response.
function xhrPut(url, { method = "PUT", headers = {}, body }, signal, onSent) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer = 0;
    let stalled = false;
    const arm = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, ms);
    };
    const onAbort = () => xhr.abort();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      arm(e.lengthComputable && e.loaded >= e.total ? REPLY_MS : STALL_MS);
      if (onSent) onSent(e.loaded);
    };
    xhr.upload.onload = () => arm(REPLY_MS);
    xhr.onload = () => {
      finish();
      const text = xhr.responseText || "";
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        headers: { get: (name) => xhr.getResponseHeader(name) },
        json: () => Promise.resolve().then(() => JSON.parse(text)),
      });
    };
    xhr.onerror = () => {
      finish();
      reject(new TypeError("network error"));
    };
    xhr.onabort = () => {
      finish();
      if (stalled) {
        reject(timeoutError("upload"));
      } else {
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      }
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort);
    arm(STALL_MS);
    xhr.send(body);
  });
}

function uploadFetch(url, options = {}, onSent = null) {
  const controller = new AbortController();
  uploads.add(controller);
  const done = () => uploads.delete(controller);
  const body = options.body;
  const useXhr = !MOCK && typeof XMLHttpRequest === "function" && typeof Blob === "function" && body instanceof Blob && body.size > 0;
  try {
    const p = useXhr ? xhrPut(url, options, controller.signal, onSent) : timedFetch(url, options, controller, REPLY_MS);
    return p.finally(done);
  } catch (err) {
    done();
    return Promise.reject(err);
  }
}

// Apps Script "start" with a deadline and a few tries. Not in `uploads`:
// a page coming back must not abort it (that would fail the item at once).
// `starter`/`tag` let the backup call reuse the same retry style.
async function startWithRetry(args, starter = startUpload, tag = "start") {
  let last = null;
  for (let attempt = 1; attempt <= START_TRIES; attempt += 1) {
    const controller = new AbortController();
    try {
      return await starter({
        ...args,
        fetchFn: (url, options) => timedFetch(url, options, controller, START_MS),
      });
    } catch (err) {
      last = err;
      // A server answer (start:...) other than a timeout or a network error is final.
      const msg = String((err && err.message) || err);
      if (new RegExp(`^${tag}:(?!http_5)`).test(msg)) break;
      if (attempt < START_TRIES) await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw last;
}

function abortUploads() {
  for (const controller of uploads) controller.abort();
  uploads.clear();
}

// Page visible again or network back: drop stalled requests, then retry every
// failed item from its own session URL (0 is the only safe place to start).
function resumeUploads() {
  abortUploads();
  const failed = state.files.filter((f) => f.status === "failed");
  if (failed.length === 0) return;
  for (const item of failed) {
    item.status = "pending";
    item.error = "";
    item.node.title = "";
    renderFile(item);
  }
  state.paused = false;
  updateControls();
  pump();
}

// --- localStorage (always guarded) ---------------------------------------
function readDoneCache() {
  try {
    const raw = window.localStorage.getItem(DONE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isCached(key) {
  return Boolean(key) && readDoneCache().includes(key);
}

function cacheKey(key) {
  if (!key) return;
  try {
    const list = readDoneCache();
    if (!list.includes(key)) {
      list.push(key);
      window.localStorage.setItem(DONE_KEY, JSON.stringify(list.slice(-2000)));
    }
  } catch {
    /* storage may be blocked */
  }
}

function readSender() {
  try {
    return String(window.localStorage.getItem(SENDER_KEY) || "").trim();
  } catch {
    return "";
  }
}

function saveSender(value) {
  try {
    window.localStorage.setItem(SENDER_KEY, value);
  } catch {
    /* storage may be blocked */
  }
}

// --- files screen (browse / download back) -------------------------------
// The model lives in browse.js (DOM-free); this part only renders it. Not one
// field of `state` (the upload queue) is touched here.
const api = {
  login: (password) => login({ endpoint: state.endpoint, fetchFn: state.fetchFn, password }),
  list: (token, folder, pageToken) =>
    listFolder({ endpoint: state.endpoint, fetchFn: state.fetchFn, token, folder, pageToken }),
  thumbs: (token, files, size) =>
    fetchThumbs({ endpoint: state.endpoint, fetchFn: state.fetchFn, token, files, size }),
  link: (token, file) => getLink({ endpoint: state.endpoint, fetchFn: state.fetchFn, token, file }),
  trash: (token, file) => trashFile({ endpoint: state.endpoint, fetchFn: state.fetchFn, token, file }),
  search: (token, q) => searchFiles({ endpoint: state.endpoint, fetchFn: state.fetchFn, token, q }),
  rename: (token, items) => renameFiles({ endpoint: state.endpoint, fetchFn: state.fetchFn, token, items }),
};

const storage = {
  getItem(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* storage may be blocked */
    }
  },
  removeItem(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* storage may be blocked */
    }
  },
};

const browser = createBrowser({ api, storage, onChange: () => renderFiles() });
const pendingLinks = new Set();
const pendingTrash = new Set();

// --- swipe rows (LINE style: slide left to show ซ่อน / ลบ) ----------------
const SWIPE_MIN = 10; // px a drag needs before it counts as horizontal
const SWIPE_OPEN = 40; // px of slide that leaves the row open
const SWIPE_CLICK_MS = 400; // a click this soon after a drag belongs to the drag
let openRow = null; // the open row's controls, one at a time

function closeOpenRow() {
  if (openRow) openRow.close();
}

// A tap outside the open row closes it; so does any scroll of the screen.
document.addEventListener(
  "pointerdown",
  (event) => {
    if (openRow && !openRow.li.contains(event.target)) openRow.close();
  },
  true,
);
window.addEventListener("scroll", () => closeOpenRow(), { passive: true, capture: true });
// One window-level pointerup keeps a drag that ends outside the row from
// sticking; each row sets the slot while it is the one being dragged.
let windowUp = null;
window.addEventListener("pointerup", () => {
  if (windowUp) windowUp();
});
let filesStarted = false;
let uiReady = false;
let lastThumbSource = null;
let filterText = "";
let organiseOpen = false;
let undoItems = null;
let undoKey = "";
let undoTimer = 0;
let tidyBusy = false;
let undoBusy = false;
const UNDO_MS = 30000;
const sortChips = Array.from(document.querySelectorAll("#files-organise-panel [data-sort]"));
const typeChips = Array.from(document.querySelectorAll("#files-organise-panel [data-type]"));

// Account page backup to Google Drive: uploads the backup JSON through the
// receiver's backupStart session (device backup folder, keeps the latest 10).
// Resolves {ok:true} when the upload finished; rejects Error("no-server") when
// the upload server is not configured yet.
async function backupToDrive(file, onProgress = null) {
  if (!state.endpoint || typeof state.fetchFn !== "function") throw new Error("no-server");
  const account = readAccount(storage);
  const profile = normalizeProfile(plannerStore.get(PROFILE_SECTION));
  const report = (loaded, total) => {
    if (typeof onProgress === "function") onProgress(loaded, total);
  };
  const result = await uploadFile({
    file,
    fetchFn: (url, options = {}) => {
      const range = /^bytes (\d+)-/.exec((options.headers && options.headers["Content-Range"]) || "");
      const base = range ? Number(range[1]) : null;
      return uploadFetch(url, options, base === null ? null : (sent) => {
        const loaded = Math.min(base + sent, file.size);
        report(loaded, file.size);
      });
    },
    chunkSize: CHUNK_SIZE,
    startSession: () =>
      startWithRetry(
        {
          endpoint: state.endpoint,
          device: account.deviceId,
          deviceName: profile.name || "เครื่องนี้",
          size: file.size,
        },
        startBackup,
        "backup",
      ),
    onProgress: (loaded, total) => report(loaded, total),
  });
  if (result && result.status === "done") return { ok: true };
  throw new Error((result && result.error) || "backup-failed");
}

// The profile name fills the upload sender field only while it is still empty.
function profileNameChanged(name) {
  if (readSender()) return;
  saveSender(name);
  if (els.senderInput) els.senderInput.value = name;
}

// Planner shell: renders on its own routes; works before boot and while the
// upload server is not configured (planner data stays on the phone).
const plannerStore = createStore(storage);
const planner = createPlanner({
  root: $("planner-screen"),
  tabbar: $("tabbar"),
  store: plannerStore,
  features: FEATURES,
  hooks: {
    openUpload: () => {
      location.hash = "#/upload";
    },
    openFiles: () => {
      location.hash = "#files";
    },
    pickMedia: () => {
      if (els.mediaInput) els.mediaInput.click();
    },
    pickFiles: () => {
      if (els.fileInput) els.fileInput.click();
    },
    queueFiles: (files) => addPicked(files),
    uploadSummary: () => ({
      total: state.files.length,
      done: state.files.filter((f) => f.status === "done" || f.status === "skipped").length,
      active: state.active,
    }),
    backupToDrive: (file, onProgress) => backupToDrive(file, onProgress),
    profileNameChanged: (name) => profileNameChanged(name),
  },
});

function googleUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname.endsWith(".google.com")) return value;
  } catch {
    /* not a URL */
  }
  return "";
}

async function requestLink(item) {
  if (pendingLinks.has(item.id)) return;
  pendingLinks.add(item.id);
  renderFiles();
  await browser.getLink(item);
  pendingLinks.delete(item.id);
  renderFiles();
}

// --- large preview overlay ----------------------------------------------
// The list thumb shows at once; the 1200 px image replaces it when it lands.
// browser.preview() caches per id, so a second tap joins the running request.
let previewId = null;
let previewSeq = 0;

async function openPreview(item) {
  const small = browser.state.thumbs.get(item.id);
  if (typeof small !== "string" || !small.startsWith("data:image/")) return;
  previewId = item.id;
  const mine = ++previewSeq;
  els.previewImg.src = small;
  els.previewImg.hidden = false;
  els.previewMsg.textContent = "กำลังโหลด…";
  els.previewMsg.hidden = false;
  els.preview.hidden = false;
  document.body.classList.add("previewing");
  const large = await browser.preview(item);
  if (mine !== previewSeq || previewId !== item.id) return;
  if (large) {
    els.previewImg.src = large;
    els.previewMsg.hidden = true;
  } else {
    els.previewMsg.textContent = "ดูภาพใหญ่ไม่ได้";
  }
}

function closePreview() {
  previewId = null;
  previewSeq += 1;
  els.preview.hidden = true;
  els.previewImg.hidden = true;
  els.previewImg.removeAttribute("src");
  document.body.classList.remove("previewing");
}

function requestTrash(item, button) {
  if (pendingTrash.has(item.id)) return;
  const yes = window.confirm(
    item.kind === "folder"
      ? 'ย้ายโฟลเดอร์ "' + item.name + '" และไฟล์ทั้งหมดข้างใน ไปถังขยะของ Drive ใช่ไหม? กู้คืนได้ภายใน 30 วัน'
      : 'ย้าย "' + item.name + '" ไปถังขยะของ Drive ใช่ไหม? กู้คืนได้ภายใน 30 วัน',
  );
  if (!yes) return;
  pendingTrash.add(item.id);
  button.disabled = true;
  els.filesStatus.textContent = "ย้ายไปถังขยะแล้ว";
  els.filesStatus.hidden = false;
  browser.trash(item).then((gone) => {
    pendingTrash.delete(item.id);
    if (gone) return;
    els.filesStatus.hidden = true;
    renderFiles();
  });
}

// The action buttons fire on the finger's lift (pointerup), not on click:
// right after a swipe, mobile Chrome swallows the first tap's click, so the
// owner had to tap ลบ twice. The click that may still follow is ignored;
// a click with no pointer before it (keyboard) still works.
const TAP_SLOP = 10; // px a finger may wander and still count as a tap
function actionButton(className, label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = label;
  let downId = null;
  let downX = 0;
  let downY = 0;
  let firedAt = 0;
  btn.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    downId = event.pointerId;
    downX = event.clientX;
    downY = event.clientY;
  });
  btn.addEventListener("pointercancel", () => {
    downId = null;
  });
  btn.addEventListener("pointerup", (event) => {
    if (downId === null || event.pointerId !== downId) return;
    downId = null;
    if (Math.abs(event.clientX - downX) > TAP_SLOP || Math.abs(event.clientY - downY) > TAP_SLOP) return;
    if (btn.disabled) return;
    event.preventDefault();
    firedAt = performance.now();
    onClick(btn);
  });
  btn.addEventListener("click", (event) => {
    if (performance.now() - firedAt < 1000) {
      event.preventDefault();
      return;
    }
    onClick(btn);
  });
  return btn;
}

function hideButton(item) {
  const hidden = browser.isHidden(item.id);
  return actionButton("fitem-act-hide", hidden ? "เลิกซ่อน" : "ซ่อน", () => {
    if (hidden) browser.unhide(item.id);
    else browser.hide(item.id);
  });
}

function deleteButton(item) {
  const btn = actionButton("fitem-act-del", "ลบ", (node) => requestTrash(item, node));
  btn.disabled = pendingTrash.has(item.id);
  return btn;
}

// Name without its 1..8 char extension, for the rename prompt.
function splitExtension(name) {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return { base: name, ext: "" };
  const ext = name.slice(dot + 1);
  if (ext.length < 1 || ext.length > 8) return { base: name, ext: "" };
  return { base: name.slice(0, dot), ext: name.slice(dot) };
}

// R5: rename one file; the server keeps the extension.
function requestRename(item) {
  const { base, ext } = splitExtension(item.name);
  const typed = window.prompt("ชื่อใหม่", base);
  if (typed === null) return;
  const nextBase = typed.trim();
  if (!nextBase) return;
  let nextName = nextBase;
  if (ext && !nextBase.toLowerCase().endsWith(ext.toLowerCase())) nextName = nextBase + ext;
  if (nextName === item.name) return;
  browser.rename([{ id: item.id, t: item.t, name: nextName, oldName: item.name }]);
}

function renameButton(item) {
  return actionButton("fitem-act-rename", "เปลี่ยนชื่อ", () => requestRename(item));
}

// The drag: pointer events on the body only, so the action buttons stay
// tappable. A vertical start lets the page scroll (touch-action pan-y).
function wireSwipe(li, body, actions) {
  let startX = 0;
  let startY = 0;
  let pos = 0;
  let down = false;
  let horizontal = false;
  let dragged = false;
  let dragEndAt = 0;
  let closedAt = 0;

  const offset = () => actions.getBoundingClientRect().width + 4;

  const apply = (value) => {
    pos = value;
    body.style.transform = value > 0 ? "translateX(-" + value + "px)" : "";
  };

  const inst = {
    li,
    close() {
      li.classList.remove("open");
      body.classList.remove("dragging");
      apply(0);
      if (openRow === inst) openRow = null;
    },
  };

  const onMove = (event) => {
    if (!down) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!horizontal) {
      if (Math.abs(dy) > SWIPE_MIN && Math.abs(dy) >= Math.abs(dx)) {
        down = false; // the page scrolls
        return;
      }
      if (Math.abs(dx) <= SWIPE_MIN || Math.abs(dx) <= Math.abs(dy)) return;
      horizontal = true;
      body.classList.add("dragging");
    }
    if (Math.abs(dx) > SWIPE_MIN) dragged = true;
    const limit = offset();
    let next = (li.classList.contains("open") ? limit : 0) - dx;
    if (next < 0) next = 0;
    if (next > limit) next = limit;
    apply(next);
    event.preventDefault();
  };

  const onUp = (event) => {
    if (!down) return;
    down = false;
    if (!horizontal) {
      // A plain tap on an open row closes it on the lift (the click may never
      // come after a swipe, see actionButton); the click that follows is eaten.
      if (event && event.type === "pointerup" && li.classList.contains("open")) {
        closedAt = performance.now();
        inst.close();
      }
      return;
    }
    horizontal = false;
    dragEndAt = performance.now();
    body.classList.remove("dragging");
    if (pos > SWIPE_OPEN) {
      if (openRow && openRow !== inst) openRow.close();
      li.classList.add("open");
      openRow = inst;
      apply(offset());
    } else {
      inst.close();
    }
  };

  body.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    down = true;
    horizontal = false;
    dragged = false;
    startX = event.clientX;
    startY = event.clientY;
    windowUp = onUp;
  });
  body.addEventListener("pointermove", onMove);
  body.addEventListener("pointerup", onUp);
  body.addEventListener("pointercancel", onUp);

  // Capture phase: a drag eats the click that a mouse sends right after it; a
  // tap on an open row closes it instead of opening the file. Taps on the
  // action buttons always pass through. A finger swipe sends no click, so the
  // drag mark expires (SWIPE_CLICK_MS) instead of eating the next tap.
  li.addEventListener(
    "click",
    (event) => {
      const now = performance.now();
      const afterDrag = dragged && now - dragEndAt < SWIPE_CLICK_MS;
      const afterClose = now - closedAt < 1000;
      dragged = false;
      closedAt = 0;
      if (actions.contains(event.target)) return;
      if (afterDrag || afterClose) {
        event.stopPropagation();
        event.preventDefault();
        return;
      }
      if (li.classList.contains("open")) {
        event.stopPropagation();
        inst.close();
      }
    },
    true,
  );
}

function buildRow(item, opts = {}) {
  const inSearch = opts.search === true;
  const li = document.createElement("li");
  li.className = inSearch ? "fitem swipe search" : "fitem swipe";
  li.dataset.id = item.id;
  const actions = document.createElement("div");
  actions.className = "fitem-actions";
  const body = document.createElement("div");
  body.className = "fitem-body";
  li.append(actions, body);
  wireSwipe(li, body, actions);
  if (item.kind !== "folder" && !inSearch) actions.append(renameButton(item));
  actions.append(hideButton(item), deleteButton(item));
  if (item.kind === "folder") {
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "fitem-open";
    openBtn.textContent = item.name;
    openBtn.addEventListener("click", () => browser.open(item));
    body.append(openBtn);
    return li;
  }
  const thumb = browser.state.thumbs.get(item.id);
  if (typeof thumb === "string" && thumb.startsWith("data:image/")) {
    const img = document.createElement("img");
    img.className = "fitem-thumb";
    img.alt = "";
    img.src = thumb;
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "fitem-thumb-btn";
    openBtn.setAttribute("aria-label", "ดูภาพใหญ่ " + item.name);
    openBtn.append(img);
    if (fileKind(item.mimeType) === "video") {
      const play = document.createElement("span");
      play.className = "fitem-play";
      play.setAttribute("aria-hidden", "true");
      openBtn.append(play);
    }
    openBtn.addEventListener("click", () => openPreview(item));
    body.append(openBtn);
  } else {
    const icon = document.createElement("span");
    icon.className = "fitem-icon";
    icon.dataset.kind = fileKind(item.mimeType);
    body.append(icon);
  }
  const name = document.createElement("span");
  name.className = "fitem-name";
  name.textContent = item.name;
  const size = document.createElement("span");
  size.className = "fitem-size";
  size.textContent = browseSize(item.size);
  if (inSearch) {
    const path = document.createElement("span");
    path.className = "fitem-path";
    path.textContent = typeof item.path === "string" ? item.path : "";
    body.append(name, path, size);
  } else {
    body.append(name, size);
  }

  const link = browser.state.links.get(item.id);
  const url = link ? googleUrl(link.url) : "";
  if (url) {
    const a = document.createElement("a");
    a.className = "fitem-link";
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "แตะเพื่อบันทึก";
    body.append(a);
  } else {
    const get = document.createElement("button");
    get.type = "button";
    get.className = "fitem-get";
    get.textContent = "โหลด";
    get.disabled = pendingLinks.has(item.id);
    get.addEventListener("click", () => requestLink(item));
    body.append(get);
  }
  return li;
}

function buildToggle(hidden) {
  const li = document.createElement("li");
  li.className = "fitem-toggle";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = browser.state.showHidden
    ? "ซ่อนไฟล์ที่ซ่อนไว้"
    : "แสดงไฟล์ที่ซ่อน (" + hidden + ")";
  btn.addEventListener("click", () => browser.toggleShowHidden());
  li.append(btn);
  return li;
}

function buildSearchHead(search) {
  const li = document.createElement("li");
  li.className = "fsearch-head";
  const text = document.createElement("p");
  text.className = "fsearch-text";
  text.textContent =
    'ผลค้นหา "' + search.q + '" ' + search.items.length + " ไฟล์" + (search.more ? " (แสดง 100 แรก)" : "");
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "fsearch-clear";
  clear.textContent = "ล้างการค้นหา";
  clear.addEventListener("click", () => {
    if (els.filesSearch) els.filesSearch.value = "";
    filterText = "";
    browser.clearSearch();
  });
  li.append(text, clear);
  return li;
}

function setStatus(text) {
  if (!els.filesStatus) return;
  els.filesStatus.textContent = text || "";
  els.filesStatus.hidden = !text;
}

function clearUndo() {
  undoItems = null;
  undoKey = "";
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = 0;
  }
  if (els.filesUndo) els.filesUndo.hidden = true;
}

function startUndo(renamed) {
  clearUndo();
  undoItems = renamed.map((r) => ({ id: r.id, t: r.t, name: r.oldName, oldName: r.name }));
  const stack = browser.state.stack;
  undoKey = stack.length ? stack[stack.length - 1].id : "";
  if (els.filesUndo) els.filesUndo.hidden = false;
  undoTimer = setTimeout(() => {
    undoTimer = 0;
    undoItems = null;
    undoKey = "";
    if (els.filesUndo) els.filesUndo.hidden = true;
  }, UNDO_MS);
}

// R4: load every page, preview the new names, confirm, then rename optimistically.
async function requestTidy() {
  if (tidyBusy) return;
  tidyBusy = true;
  if (els.filesTidy) els.filesTidy.disabled = true;
  clearUndo();
  setStatus("");
  try {
    const loaded = await browser.loadMore();
    const s = browser.state;
    if (!loaded || s.view !== "list" || s.search) return;
    const top = s.stack[s.stack.length - 1];
    const targets = tidyNames(s.items, top ? top.name : null);
    if (targets.length === 0) {
      setStatus("ชื่อไฟล์เป็นระเบียบอยู่แล้ว");
      return;
    }
    const first = targets[0];
    const yes = window.confirm(
      "ตั้งชื่อใหม่ " + targets.length + ' ไฟล์ เช่น "' + first.oldName + '" → "' + first.name + '" ใช่ไหม?',
    );
    if (!yes) return;
    const outcome = await browser.rename(targets);
    if (outcome.auth) return;
    if (outcome.renamed.length > 0) {
      setStatus("ตั้งชื่อใหม่แล้ว " + outcome.renamed.length + " ไฟล์");
      startUndo(outcome.renamed);
    }
  } finally {
    tidyBusy = false;
    if (els.filesTidy) els.filesTidy.disabled = false;
  }
}

async function requestUndo() {
  if (!undoItems || undoBusy) return;
  const items = undoItems;
  undoBusy = true;
  clearUndo();
  setStatus("");
  try {
    const outcome = await browser.rename(items);
    if (outcome.auth) return;
    if (outcome.renamed.length > 0) setStatus("เลิกทำแล้ว");
  } finally {
    undoBusy = false;
  }
}

function renderFiles() {
  const s = browser.state;
  const onLogin = s.view === "login";
  const searching = !onLogin && s.search !== null;
  els.filesLogin.hidden = !onLogin;
  els.filesPath.hidden = onLogin;
  els.filesTools.hidden = onLogin;
  els.filesHint.hidden = onLogin;
  els.filesList.hidden = onLogin;
  els.filesMore.hidden = onLogin || searching || !s.nextPageToken;
  els.filesLogout.hidden = onLogin;
  if (els.filesLogoutTop) els.filesLogoutTop.hidden = onLogin;

  if (onLogin) {
    filterText = "";
    if (els.filesSearch && els.filesSearch.value) els.filesSearch.value = "";
    if (undoItems || undoTimer) clearUndo();
    setStatus("");
  }

  els.filesPath.textContent = "อัปจากมือถือ" + s.stack.map((entry) => " / " + entry.name).join("");
  const errCode = (searching && s.search.error) || s.error;
  els.filesError.textContent = errCode ? errorText(errCode) : "";
  els.filesError.hidden = !errCode;

  if (els.filesOrganise) {
    const nonDefault = s.sort !== "newest" || s.type !== "all";
    els.filesOrganise.textContent = nonDefault ? "จัดเรียง •" : "จัดเรียง";
    els.filesOrganise.classList.toggle("is-on", nonDefault);
    els.filesOrganise.setAttribute("aria-expanded", organiseOpen ? "true" : "false");
  }
  if (els.filesOrganisePanel) els.filesOrganisePanel.hidden = onLogin || !organiseOpen;
  for (const chip of sortChips) chip.setAttribute("aria-pressed", chip.dataset.sort === s.sort ? "true" : "false");
  for (const chip of typeChips) chip.setAttribute("aria-pressed", chip.dataset.type === s.type ? "true" : "false");
  if (els.filesTidy) {
    const hasFile = !onLogin && !searching && s.items.some((item) => item && item.kind === "file");
    els.filesTidy.hidden = !hasFile;
    els.filesTidy.disabled = tidyBusy;
  }

  const folderId = s.stack.length ? s.stack[s.stack.length - 1].id : "";
  if (undoItems && undoKey !== folderId) {
    clearUndo();
    setStatus("");
  }

  while (els.filesList.firstChild) els.filesList.removeChild(els.filesList.firstChild);
  openRow = null;
  let shown = 0;
  const isHiddenRow = (item) => !s.showHidden && browser.isHidden(item.id);
  if (searching) {
    els.filesList.append(buildSearchHead(s.search));
    for (const item of s.search.items) {
      if (!item || pendingTrash.has(item.id) || isHiddenRow(item)) continue;
      els.filesList.append(buildRow(item, { search: true }));
      shown += 1;
    }
  } else {
    const rows = filterItems(viewItems(s.items, { sort: s.sort, type: s.type }), filterText);
    for (const item of rows) {
      if (pendingTrash.has(item.id) || isHiddenRow(item)) continue;
      els.filesList.append(buildRow(item));
      shown += 1;
    }
  }
  let hidden = 0;
  if (!onLogin) {
    hidden = searching
      ? s.search.items.reduce((n, item) => n + (item && browser.isHidden(item.id) ? 1 : 0), 0)
      : browser.hiddenCount();
  }
  const toggle = !onLogin && (hidden > 0 || s.showHidden);
  if (toggle) els.filesList.append(buildToggle(hidden));
  els.filesEmpty.hidden = onLogin || searching || s.busy || shown > 0 || toggle || s.items.length > 0;

  const source = searching ? s.search.items : s.items;
  if (source !== lastThumbSource) {
    lastThumbSource = source;
    if (!onLogin && source.length > 0) browser.loadThumbs();
  }
}

function showFiles() {
  els.mainScreen.hidden = true;
  els.filesScreen.hidden = false;
  if (!filesStarted) {
    filesStarted = true;
    browser.start();
  }
}

function showMain() {
  els.filesScreen.hidden = true;
  els.mainScreen.hidden = !uiReady;
  if (els.preview && !els.preview.hidden) closePreview();
}

function applyRoute() {
  const route = parseRoute(location.hash);
  document.body.dataset.route = route.name;
  planner.setActive(route);
  document.body.classList.toggle("on-upload", route.name === "upload" || (route.name === "files" && !uiReady));
  if (route.name === "files") {
    planner.hide();
    if (uiReady) showFiles();
    else showMain();
    return;
  }
  if (route.name === "upload") {
    planner.hide();
    showMain();
    return;
  }
  els.mainScreen.hidden = true;
  els.filesScreen.hidden = true;
  if (els.preview && !els.preview.hidden) closePreview();
  planner.render(route);
}

// --- rendering shell -----------------------------------------------------
function renderFile(item) {
  const li = item.node;
  const status = STATUS_TEXT[item.status] || "";
  li.dataset.status = item.status;
  const pct = item.file.size === 0 ? (item.status === "done" ? 100 : 0) : Math.round((item.loaded / item.file.size) * 100);
  li.querySelector(".file-status").textContent = item.status === "uploading" ? `${pct}%` : status;
  li.querySelector("progress").value = Math.min(100, pct);
}

function addFileEntry(file) {
  const item = {
    id: ++state.fileSeq,
    file,
    key: "",
    status: "pending",
    loaded: 0,
    error: "",
    sessionUrl: null,
    node: null,
  };
  const li = document.createElement("li");
  li.className = "file";
  li.dataset.status = "pending";
  const top = document.createElement("div");
  top.className = "file-top";
  const name = document.createElement("span");
  name.className = "file-name";
  name.textContent = file.name;
  const size = document.createElement("span");
  size.className = "file-size";
  size.textContent = formatSize(file.size);
  top.append(name, size);
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = 0;
  const status = document.createElement("span");
  status.className = "file-status";
  status.textContent = STATUS_TEXT.pending;
  li.append(top, bar, status);
  item.node = li;
  els.fileList.append(li);
  state.files.push(item);
  els.empty.hidden = true;
  updateControls();
  item.fileKeyPromise = fileKey(file);
  item.fileKeyPromise.then((key) => {
    item.key = key;
  }).catch(() => {});
  item.resumeKeyPromise = resumeKey(file).catch(() => "");
  item.fingerprintPromise = fingerprint(file).catch(() => "");
  return item;
}

function updateTotals() {
  const totalBytes = state.files.reduce((sum, f) => sum + f.file.size, 0);
  const loadedBytes = state.files.reduce((sum, f) => sum + Math.min(f.loaded, f.file.size), 0);
  const pct = totalBytes === 0 ? 0 : Math.round((loadedBytes / totalBytes) * 100);
  els.totalBar.value = Math.min(100, pct);
  els.totalText.textContent = `${els.totalBar.value}%`;
}

function updateControls() {
  const hasFiles = state.files.length > 0;
  document.body.classList.toggle("has-files", hasFiles);
  els.startBtn.disabled = !hasFiles || state.paused;
  els.retryBtn.hidden = !state.files.some((f) => f.status === "failed");
}

// --- wake lock / unload guard -------------------------------------------
async function requestWakeLock() {
  if (!("wakeLock" in navigator)) return;
  try {
    const lock = await Promise.race([
      navigator.wakeLock.request("screen"),
      new Promise((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    if (!lock) return;
    state.wakeLock = lock;
    lock.addEventListener("release", () => {
      state.wakeLock = null;
    });
  } catch {
    /* unsupported or refused: keep uploading */
  }
}

async function releaseWakeLock() {
  try {
    if (state.wakeLock) await state.wakeLock.release();
  } catch {
    /* ignore */
  }
  state.wakeLock = null;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (!state.paused && state.active > 0 && !state.wakeLock) {
    requestWakeLock();
  }
  resumeUploads();
  if (state.endpoint) planner.autoBackupIfDue();
});

window.addEventListener("online", resumeUploads);

window.addEventListener("beforeunload", (event) => {
  if (state.active > 0) {
    event.preventDefault();
    event.returnValue = "";
  }
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      /* app works without the shell cache */
    });
  });
}

// --- queue ---------------------------------------------------------------
async function runItem(item) {
  try {
    // Both keys may still be hashing when an item starts: wait for them.
    const key = (await item.fileKeyPromise.catch(() => "")) || item.key;
    item.key = key;
    const zero = item.file.size === 0;
    const rkey = zero ? "" : await item.resumeKeyPromise;
    if (key && isCached(key)) {
      item.status = "skipped";
      item.loaded = item.file.size;
      renderFile(item);
      updateTotals();
      return;
    }
    let fp = "";
    if (rkey) {
      fp = await item.fingerprintPromise;
      // A resumed session from an earlier visit, but only for a file whose
      // bytes match the entry; one picked file may use an entry only once.
      if (!item.sessionUrl && fp && !usedResumeKeys.has(rkey)) {
        const entry = findMatch(readLedger(storage, Date.now()), rkey, item.file.size, fp);
        if (entry) {
          item.sessionUrl = entry.url;
          usedResumeKeys.add(rkey);
        }
      }
    }
    const result = await uploadFile({
      file: item.file,
      // Bytes sent inside a chunk move the bar: loaded = chunk start + sent.
      fetchFn: (url, options = {}) => {
        const range = /^bytes (\d+)-/.exec((options.headers && options.headers["Content-Range"]) || "");
        const base = range ? Number(range[1]) : null;
        return uploadFetch(url, options, base === null ? null : (sent) => {
          const loaded = Math.min(base + sent, item.file.size);
          if (loaded <= item.loaded) return;
          item.loaded = loaded;
          renderFile(item);
          updateTotals();
        });
      },
      sessionUrl: item.sessionUrl,
      chunkSize: CHUNK_SIZE,
      appProperties: key ? appPropertiesFor(key) : null,
      startSession: () =>
        startWithRetry({
          endpoint: state.endpoint,
          fileName: item.file.name,
          mimeType: item.file.type || "application/octet-stream",
          size: item.file.size,
          sender: readSender(),
        }),
      onSession: (url) => {
        if (rkey && fp) saveEntry(storage, rkey, { url, size: item.file.size, name: item.file.name, fp });
      },
      onProgress: (loaded) => {
        item.loaded = loaded;
        renderFile(item);
        updateTotals();
      },
    });
    if (result.status === "done") {
      item.status = "done";
      item.loaded = item.file.size;
      item.sessionUrl = null;
      state.doneCount += 1;
      cacheKey(item.key);
      if (rkey) dropEntry(storage, rkey);
    } else if (result.status === "needAuth") {
      item.sessionUrl = result.sessionUrl || item.sessionUrl;
      item.status = "failed";
      item.error = "เซิร์ฟเวอร์ปฏิเสธ ลองใหม่";
      item.node.title = item.error;
    } else {
      item.sessionUrl = result.sessionUrl || item.sessionUrl;
      item.status = "failed";
      item.error = result.error || "ไม่ทราบสาเหตุ";
      item.node.title = item.error;
    }
  } catch (err) {
    item.status = "failed";
    item.error = String(err);
    item.node.title = item.error;
  } finally {
    renderFile(item);
    updateTotals();
    updateControls();
  }
}

// Failed items get two automatic retries (from their own session URL) before
// the retry button is the only way; returns true when a retry is scheduled.
const AUTO_RETRIES = 2;
function autoRetry() {
  const again = state.files.filter((f) => f.status === "failed" && (f.autoRetries || 0) < AUTO_RETRIES);
  if (again.length === 0) return false;
  for (const f of again) f.autoRetries = (f.autoRetries || 0) + 1;
  setTimeout(() => {
    if (!state.paused && !state.pumping) resumeUploads();
  }, 3000);
  return true;
}

async function pump() {
  if (state.pumping) return;
  state.pumping = true;
  setState("uploading");
  els.statusLine.textContent = "";
  await requestWakeLock();
  try {
    for (;;) {
      if (state.paused) break;
      const next = state.files.find((f) => f.status === "pending");
      if (!next) {
        if (state.active === 0) break;
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      if (state.active >= MAX_CONCURRENT) {
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      state.active += 1;
      next.status = "uploading";
      renderFile(next);
      runItem(next).finally(() => {
        state.active -= 1;
      });
    }
    while (state.active > 0) await new Promise((r) => setTimeout(r, 50));
  } finally {
    state.pumping = false;
  }
  await releaseWakeLock();
  if (state.paused) return;
  if (state.files.some((f) => f.status === "pending")) return pump();
  const failed = state.files.filter((f) => f.status === "failed").length;
  const pending = state.files.filter((f) => f.status === "pending").length;
  if (pending === 0 && failed === 0) {
    els.statusLine.textContent = `ส่งเสร็จ ${state.doneCount} ไฟล์`;
    setState("done");
    try {
      els.statusLine.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch {
      /* unsupported: banner still shows */
    }
  } else if (failed > 0 && autoRetry()) {
    els.statusLine.textContent = `เน็ตสะดุด กำลังลองส่ง ${failed} ไฟล์ใหม่…`;
  } else if (failed > 0) {
    els.statusLine.textContent = `ส่งเสร็จ ${state.doneCount} · ไม่สำเร็จ ${failed}`;
    setState("failed");
    try {
      els.statusLine.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch {
      /* unsupported: banner still shows */
    }
  }
  updateControls();
}

// --- wiring --------------------------------------------------------------
function addPicked(files) {
  if ((document.body.dataset.state === "done" || document.body.dataset.state === "failed") && !state.pumping) {
    setState("ready");
    els.statusLine.textContent = "";
  }
  for (const file of Array.from(files || [])) addFileEntry(file);
  updateControls();
}

function onFilesPicked(input) {
  addPicked(input.files);
  input.value = "";
}

async function boot() {
  setState("boot");
  const endpoint = MOCK ? MOCK_ENDPOINT : UPLOAD_ENDPOINT;
  if (!MOCK && (!endpoint || endpoint === ENDPOINT_PLACEHOLDER)) {
    els.notice.textContent = "ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์รับไฟล์";
    els.notice.hidden = false;
    setState("notice");
    return;
  }
  state.endpoint = endpoint;
  if (MOCK) {
    const mock = await import("./mock.js");
    state.fetchFn = mock.createFetch();
  } else {
    state.fetchFn = (...args) => fetch(...args);
  }
  els.mainScreen.hidden = false;
  setState("ready");
  updateControls();
  uiReady = true;
  const waiting = Object.keys(readLedger(storage, Date.now())).length;
  if (waiting > 0) els.statusLine.textContent = `ค้าง ${waiting} ไฟล์ · เลือกไฟล์เดิมเพื่อส่งต่อ`;
  applyRoute();
  // Automatic backup check 3 s after boot (silent; only when the server is configured).
  setTimeout(() => {
    if (state.endpoint) planner.autoBackupIfDue();
  }, 3000);
}

if (els.senderInput) {
  els.senderInput.value = readSender();
  els.senderInput.addEventListener("input", () => saveSender(els.senderInput.value));
}

if (els.pickMedia) els.pickMedia.addEventListener("click", () => els.mediaInput.click());
if (els.pickFiles) els.pickFiles.addEventListener("click", () => els.fileInput.click());
if (els.mediaInput) els.mediaInput.addEventListener("change", () => onFilesPicked(els.mediaInput));
if (els.fileInput) els.fileInput.addEventListener("change", () => onFilesPicked(els.fileInput));

if (els.startBtn) {
  els.startBtn.addEventListener("click", () => {
    state.paused = false;
    pump();
  });
}

if (els.retryBtn) {
  els.retryBtn.addEventListener("click", () => {
    for (const item of state.files) {
      if (item.status === "failed") {
        item.status = "pending";
        item.error = "";
        renderFile(item);
      }
    }
    state.paused = false;
    updateControls();
    pump();
  });
}

if (els.openFiles) {
  els.openFiles.addEventListener("click", () => {
    location.hash = "#files";
  });
}

if (els.filesBack) {
  els.filesBack.addEventListener("click", async () => {
    if (!(await browser.up())) location.hash = "#/upload";
  });
}

if (els.filesMore) els.filesMore.addEventListener("click", () => browser.more());
if (els.filesLogout) els.filesLogout.addEventListener("click", () => browser.logout());

if (els.filesLogoutTop) {
  els.filesLogoutTop.addEventListener("click", () => {
    if (!window.confirm("ออกจากระบบใช่ไหม? ต้องใส่รหัสใหม่เพื่อดูไฟล์")) return;
    clearUndo();
    setStatus("");
    browser.logout();
  });
}

if (els.filesSearch) {
  els.filesSearch.addEventListener("input", () => {
    filterText = els.filesSearch.value;
    renderFiles();
  });
}
if (els.filesSearchForm) {
  els.filesSearchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const q = els.filesSearch.value.trim();
    if (!q) {
      browser.clearSearch();
      return;
    }
    browser.search(q);
  });
}
if (els.filesOrganise) {
  els.filesOrganise.addEventListener("click", () => {
    organiseOpen = !organiseOpen;
    renderFiles();
  });
}
for (const chip of sortChips) chip.addEventListener("click", () => browser.setSort(chip.dataset.sort));
for (const chip of typeChips) chip.addEventListener("click", () => browser.setType(chip.dataset.type));
if (els.filesTidy) els.filesTidy.addEventListener("click", () => requestTidy());
if (els.filesUndo) els.filesUndo.addEventListener("click", () => requestUndo());

if (els.previewClose) els.previewClose.addEventListener("click", closePreview);
if (els.preview) {
  els.preview.addEventListener("click", (event) => {
    if (event.target === els.preview) closePreview();
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && els.preview && !els.preview.hidden) closePreview();
});

if (els.filesLogin) {
  els.filesLogin.addEventListener("submit", (event) => {
    event.preventDefault();
    browser.login(els.filesPass.value);
    els.filesPass.value = "";
  });
}

window.addEventListener("hashchange", applyRoute);

applyRoute();
boot();
