// app.js — UI, queue (2 at a time), resume-after-reauth and progress.
// All network work goes through uploader.js / drive.js with an injected fetch:
// the real one in production, mock.js's in-memory one under `?mock=1`.

import { CLIENT_ID, PLACEHOLDER_CLIENT_ID, SCOPE, CHUNK_SIZE } from "./config.js";
import { ensureUploadFolder, alreadyUploaded, fileKey, appPropertiesFor } from "./drive.js";
import { uploadFile } from "./uploader.js";
import {
  STATE_KEY,
  TRIED_KEY,
  buildAuthUrl,
  inAppBrowser,
  lineExternalUrl,
  newState,
  parseAuthHash,
  readToken,
  redirectUriFor,
  saveToken,
} from "./auth-redirect.js";

const DONE_KEY = "cloudup.done";
const MAX_CONCURRENT = 2;
const MOCK = /(?:^|[?&])mock=1(?:&|$)/.test(window.location.search);
// Session storage can throw (private mode): then the redirect guard cannot
// persist, so we never auto-redirect from there and show the button instead.
const SESSION = probeSession();

function probeSession() {
  try {
    const probe = "__cloudup_probe__";
    window.sessionStorage.setItem(probe, "1");
    window.sessionStorage.removeItem(probe);
    return { store: window.sessionStorage, available: true };
  } catch {
    return { store: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, available: false };
  }
}

const state = {
  token: null,
  fetchFn: null,
  auth: null,
  rootFolderId: null,
  dayFolderId: null,
  files: [],
  active: 0,
  pumping: false,
  paused: false,
  doneCount: 0,
  wakeLock: null,
  fileSeq: 0,
};

const $ = (id) => document.getElementById(id);

const els = {
  notice: $("notice"),
  copyLinkBtn: $("copy-link-btn"),
  signinScreen: $("signin-screen"),
  signinBtn: $("signin-btn"),
  mainScreen: $("main-screen"),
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
  reauthBtn: $("reauth-btn"),
  statusLine: $("status-line"),
};

const STATUS_TEXT = {
  pending: "รอ",
  uploading: "กำลังอัป",
  done: "เสร็จ",
  skipped: "ข้ามเพราะมีแล้ว",
  failed: "ล้มเหลว",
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

// --- rendering shell -----------------------------------------------------
function renderFile(item) {
  const li = item.node;
  const status = STATUS_TEXT[item.status] || "";
  li.dataset.status = item.status;
  li.querySelector(".file-status").textContent = status;
  const pct = item.file.size === 0 ? (item.status === "done" ? 100 : 0) : Math.round((item.loaded / item.file.size) * 100);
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
  fileKey(file).then((key) => {
    item.key = key;
  });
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
  if (document.visibilityState === "visible" && !state.paused && state.active > 0 && !state.wakeLock) {
    requestWakeLock();
  }
});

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

// --- auth ----------------------------------------------------------------
function goToGoogle() {
  const oauthState = newState();
  try {
    SESSION.store.setItem(STATE_KEY, oauthState);
  } catch {
    /* the state check then fails once and shows the button */
  }
  els.statusLine.textContent = "กำลังพาไปเข้าสู่ระบบ Google…";
  window.location.assign(
    buildAuthUrl({ clientId: CLIENT_ID, redirectUri: redirectUriFor(window.location), scope: SCOPE, state: oauthState })
  );
}

function startWithToken(token) {
  onToken({ access_token: token });
  loadGis()
    .then(() => {
      state.auth = window.google.accounts.oauth2;
    })
    .catch(() => {
      /* GIS is only needed by the re-auth button; uploading works without it */
    });
}

function makeTokenClient() {
  return state.auth.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPE,
    callback: (resp) => onToken(resp),
    error_callback: (err) => onAuthError(err),
  });
}

function onToken(resp) {
  if (!resp || !resp.access_token) {
    onAuthError(resp);
    return;
  }
  state.token = resp.access_token;
  if (!MOCK) {
    try {
      saveToken(SESSION.store, resp.access_token, resp.expires_in || 3600, Date.now());
    } catch {
      /* storage may be blocked: the session still works while the tab lives */
    }
  }
  els.signinScreen.hidden = true;
  els.mainScreen.hidden = false;
  els.reauthBtn.hidden = true;
  els.statusLine.textContent = "";
  setState("ready");
  updateControls();
  if (state.paused) {
    state.paused = false;
    pump();
  }
}

function onAuthError(err) {
  const message = (err && (err.message || err.type)) || "unknown";
  els.statusLine.textContent = `เข้าสู่ระบบไม่สำเร็จ (${message})`;
  setState("auth-error");
}

function loadGis() {
  return new Promise((resolve, reject) => {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("โหลด Google Identity Services ไม่ได้"));
    document.head.append(script);
  });
}

// --- queue ---------------------------------------------------------------
async function getFolder() {
  if (state.dayFolderId) return state.dayFolderId;
  const { rootId, dayId } = await ensureUploadFolder(state.token, state.fetchFn);
  state.rootFolderId = rootId;
  state.dayFolderId = dayId;
  return dayId;
}

async function runItem(item) {
  try {
    if (item.key && isCached(item.key)) {
      item.status = "skipped";
      item.loaded = item.file.size;
      renderFile(item);
      updateTotals();
      return;
    }
    const folderId = await getFolder();
    if (item.key) {
      const exists = await alreadyUploaded(state.token, null, item.key, state.fetchFn);
      if (exists) {
        item.status = "skipped";
        item.loaded = item.file.size;
        cacheKey(item.key);
        renderFile(item);
        updateTotals();
        return;
      }
    }
    const result = await uploadFile({
      file: item.file,
      folderId,
      token: state.token,
      fetchFn: state.fetchFn,
      sessionUrl: item.sessionUrl,
      chunkSize: CHUNK_SIZE,
      appProperties: item.key ? appPropertiesFor(item.key) : null,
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
    } else if (result.status === "needAuth") {
      item.sessionUrl = result.sessionUrl || item.sessionUrl;
      state.paused = true;
      item.status = "pending";
      els.reauthBtn.hidden = false;
      els.statusLine.textContent = "เซสชันหมดอายุ แตะปุ่มด้านบนเพื่อเข้าสู่ระบบอีกครั้ง";
      setState("need-auth");
    } else {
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
    els.statusLine.textContent = `อัปโหลดเสร็จ ${state.doneCount} ไฟล์`;
    setState("done");
  } else if (failed > 0) {
    els.statusLine.textContent = `อัปโหลดเสร็จ ${state.doneCount} ไฟล์ ล้มเหลว ${failed} ไฟล์`;
    setState("failed");
  }
  updateControls();
}

// --- wiring --------------------------------------------------------------
function onFilesPicked(input) {
  for (const file of Array.from(input.files || [])) addFileEntry(file);
  input.value = "";
  updateControls();
}

function showSignin(statusText) {
  setState("signed-out");
  els.signinScreen.hidden = false;
  els.statusLine.textContent = statusText || "";
  updateControls();
}

// Google refuses OAuth inside in-app WebViews: ask for the real browser instead.
function showInAppNotice() {
  els.notice.textContent =
    'เปิดในแอปนี้ล็อกอิน Google ไม่ได้ — แตะ ⋮ หรือ ... มุมขวาแล้วเลือก "เปิดในเบราว์เซอร์" (Chrome)';
  els.notice.hidden = false;
  els.copyLinkBtn.hidden = false;
  els.signinScreen.hidden = true;
  setState("notice");
}

function copyLink() {
  const link = `${window.location.origin}${window.location.pathname}`;
  const fallback = () => {
    els.copyLinkBtn.textContent = link;
  };
  try {
    navigator.clipboard
      .writeText(link)
      .then(() => {
        els.copyLinkBtn.textContent = "คัดลอกแล้ว";
      })
      .catch(fallback);
  } catch {
    fallback();
  }
}

async function boot() {
  setState("boot");
  if (MOCK) {
    const mock = await import("./mock.js");
    state.fetchFn = mock.createFetch();
    state.auth = mock.createAuth();
    setState("signed-out");
    els.signinScreen.hidden = false;
    updateControls();
    return;
  }
  {
    if (!CLIENT_ID || CLIENT_ID === PLACEHOLDER_CLIENT_ID) {
      els.notice.hidden = false;
      setState("notice");
      return;
    }
    state.fetchFn = (...args) => fetch(...args);

    const kind = inAppBrowser(navigator.userAgent);
    if (kind) {
      const external = kind === "line" ? lineExternalUrl(window.location.href) : null;
      if (external) {
        window.location.replace(external);
        return;
      }
      showInAppNotice();
      return;
    }

    const parsed = parseAuthHash(window.location.hash);
    if (parsed) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (parsed.accessToken && parsed.state === SESSION.store.getItem(STATE_KEY)) {
        try {
          saveToken(SESSION.store, parsed.accessToken, parsed.expiresIn, Date.now());
        } catch {
          /* keep the in-memory token */
        }
        SESSION.store.removeItem(STATE_KEY);
        SESSION.store.removeItem(TRIED_KEY);
        startWithToken(parsed.accessToken);
        return;
      }
      const reason = parsed.error || "state";
      showSignin(`เข้าสู่ระบบไม่สำเร็จ (${reason})`);
      return;
    }

    const stored = readToken(SESSION.store, Date.now());
    if (stored) {
      startWithToken(stored);
      return;
    }

    if (SESSION.available && SESSION.store.getItem(TRIED_KEY) !== "1") {
      try {
        SESSION.store.setItem(TRIED_KEY, "1");
      } catch {
        /* one more try is harmless */
      }
      goToGoogle();
      return;
    }
    showSignin("");
  }
}

if (els.signinBtn) {
  els.signinBtn.addEventListener("click", () => {
    if (MOCK) {
      try {
        makeTokenClient().requestAccessToken();
      } catch (err) {
        onAuthError(err);
      }
      return;
    }
    try {
      SESSION.store.removeItem(TRIED_KEY);
    } catch {
      /* ignore */
    }
    goToGoogle();
  });
}

if (els.copyLinkBtn) {
  els.copyLinkBtn.addEventListener("click", copyLink);
}

if (els.reauthBtn) {
  els.reauthBtn.addEventListener("click", () => {
    if (!MOCK && !state.auth) {
      // GIS never loaded: a redirect loses the picked files but re-auth works.
      try {
        SESSION.store.removeItem(TRIED_KEY);
      } catch {
        /* ignore */
      }
      goToGoogle();
      return;
    }
    try {
      makeTokenClient().requestAccessToken({ prompt: "" });
    } catch (err) {
      onAuthError(err);
    }
  });
}

if (els.pickMedia) els.pickMedia.addEventListener("click", () => els.mediaInput.click());
if (els.pickFiles) els.pickFiles.addEventListener("click", () => els.fileInput.click());
if (els.mediaInput) els.mediaInput.addEventListener("change", () => onFilesPicked(els.mediaInput));
if (els.fileInput) els.fileInput.addEventListener("change", () => onFilesPicked(els.fileInput));

if (els.startBtn) {
  els.startBtn.addEventListener("click", () => {
    state.paused = false;
    els.reauthBtn.hidden = true;
    pump();
  });
}

if (els.retryBtn) {
  els.retryBtn.addEventListener("click", () => {
    for (const item of state.files) {
      if (item.status === "failed") {
        item.status = "pending";
        item.error = "";
        item.sessionUrl = null;
        renderFile(item);
      }
    }
    state.paused = false;
    updateControls();
    pump();
  });
}

boot();
