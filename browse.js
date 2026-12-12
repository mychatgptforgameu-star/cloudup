// browse.js — DOM-free browser model for the "view files / download back" screen.
// Pure module: the server calls (`api`), the storage and the change hook are
// injected, so the whole model runs under `node --test` without a page.

export const TOKEN_KEY = "cloudup.token";
export const THUMB_BATCH = 20;
export const THUMB_SIZE = 320;
export const PREVIEW_SIZE = 1200;

const FOLDER_MIME = "application/vnd.google-apps.folder";
const UNKNOWN_TEXT = "เซิร์ฟเวอร์มีปัญหา ลองใหม่อีกครั้ง";

const ERROR_TEXT = {
  bad_password: "รหัสไม่ถูกต้อง",
  locked: "ใส่รหัสผิดหลายครั้ง รอ 10 นาทีแล้วลองใหม่",
  auth: "หมดเวลา กรุณาใส่รหัสอีกครั้ง",
  not_configured: "ยังไม่ได้ตั้งรหัสที่เซิร์ฟเวอร์",
  not_found: "ไม่พบไฟล์นี้แล้ว",
  no_download: "ไฟล์นี้โหลดกลับไม่ได้",
  network: "เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง",
};

/** Human size: "0 B", "1 KB", "1.0 MB", "1.00 GB"; "" for anything unusable. */
export function formatSize(n) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

/** Split `arr` into runs of at most `n`. */
export function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Thai text for a server error code; unknown and `drive_*` codes get the last row. */
export function errorText(code) {
  return Object.prototype.hasOwnProperty.call(ERROR_TEXT, code) ? ERROR_TEXT[code] : UNKNOWN_TEXT;
}

/** "folder", "image", "video" or "file" from a mime type. */
export function fileKind(mime) {
  if (mime === FOLDER_MIME) return "folder";
  if (typeof mime !== "string") return "file";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  return "file";
}

/**
 * Build the files-screen model.
 * `api` = { login(password), list(token, folder, pageToken), thumbs(token, files, size), link(token, file) };
 * promises of the server's JSON; a rejection means a network failure.
 * `storage` = { getItem, setItem, removeItem } (localStorage shaped).
 * `onChange` runs after every state change.
 */
export function createBrowser({ api, storage, onChange }) {
  const state = {
    view: "login",
    busy: false,
    error: null,
    stack: [],
    items: [],
    nextPageToken: null,
    thumbs: new Map(),
    links: new Map(),
  };

  // Large previews, per file id, for this page session. A pending request is
  // stored too, so a second tap while loading joins it instead of repeating it.
  const previews = new Map();

  const tick = () => {
    if (onChange) onChange();
  };

  let token = null;
  // Answer guard: a folder load only lands while its number is the latest.
  let seq = 0;

  function readToken() {
    try {
      return storage.getItem(TOKEN_KEY) || null;
    } catch {
      return null;
    }
  }

  function writeToken(value) {
    try {
      storage.setItem(TOKEN_KEY, value);
    } catch {
      /* storage may be blocked */
    }
  }

  function dropToken() {
    try {
      storage.removeItem(TOKEN_KEY);
    } catch {
      /* storage may be blocked */
    }
  }

  function resetLists() {
    state.items = [];
    state.nextPageToken = null;
    state.thumbs = new Map();
    state.links = new Map();
  }

  function failAuth() {
    token = null;
    dropToken();
    state.view = "login";
    state.busy = false;
    state.error = "auth";
    tick();
  }

  // One list call. `append` adds to the current items (paging) instead of
  // replacing them. Resolves to the answer, or null when dropped or failed.
  async function loadPage(folder, pageToken, append) {
    const mine = ++seq;
    state.busy = true;
    tick();
    let answer;
    try {
      answer = await api.list(token, folder, pageToken === undefined ? null : pageToken);
    } catch {
      if (mine !== seq) return null;
      state.busy = false;
      state.error = "network";
      tick();
      return null;
    }
    if (mine !== seq) return null;
    state.busy = false;
    if (!answer || answer.ok === false) {
      if (answer && answer.error === "auth") {
        failAuth();
        return null;
      }
      state.error = (answer && answer.error) || "server";
      tick();
      return null;
    }
    state.items = append ? state.items.concat(answer.items || []) : answer.items || [];
    state.nextPageToken = answer.nextPageToken || null;
    tick();
    return answer;
  }

  function topFolder() {
    const top = state.stack[state.stack.length - 1];
    return top ? { id: top.id, t: top.t } : null;
  }

  async function start() {
    token = readToken();
    if (!token) {
      state.view = "login";
      tick();
      return;
    }
    state.view = "list";
    state.error = null;
    tick();
    await loadPage(null, null, false);
  }

  async function login(password) {
    state.busy = true;
    state.error = null;
    tick();
    let answer;
    try {
      answer = await api.login(password);
    } catch {
      state.busy = false;
      state.error = "network";
      tick();
      return;
    }
    state.busy = false;
    if (!answer || answer.ok === false) {
      state.error = (answer && answer.error) || "server";
      tick();
      return;
    }
    token = answer.token;
    writeToken(answer.token);
    state.view = "list";
    state.stack = [];
    state.error = null;
    resetLists();
    tick();
    await loadPage(null, null, false);
  }

  async function open(item) {
    state.stack.push({ id: item.id, t: item.t, name: item.name });
    state.error = null;
    resetLists();
    tick();
    await loadPage({ id: item.id, t: item.t }, null, false);
  }

  async function up() {
    if (state.stack.length === 0) return false;
    state.stack.pop();
    state.error = null;
    resetLists();
    tick();
    await loadPage(topFolder(), null, false);
    return true;
  }

  async function more() {
    if (!state.nextPageToken) return;
    await loadPage(topFolder(), state.nextPageToken, true);
  }

  async function loadThumbs() {
    const wanted = state.items.filter(
      (item) => item && item.kind === "file" && item.hasThumb && !state.thumbs.has(item.id),
    );
    const mine = seq;
    for (const batch of chunk(wanted, THUMB_BATCH)) {
      if (mine !== seq) return;
      let answer;
      try {
        answer = await api.thumbs(token, batch.map(({ id, t }) => ({ id, t })), THUMB_SIZE);
      } catch {
        // A dead batch only stops this run; no error on screen.
        return;
      }
      if (mine !== seq) return;
      if (!answer || answer.ok === false) {
        if (answer && answer.error === "auth") failAuth();
        return;
      }
      const got = answer.thumbs || {};
      for (const item of batch) {
        if (Object.prototype.hasOwnProperty.call(got, item.id)) state.thumbs.set(item.id, got[item.id]);
      }
      tick();
    }
  }

  /**
   * Large preview for one file: the data URI, or null when it cannot be had.
   * Cached per id for the session; a failed id is dropped so a later tap retries.
   */
  async function preview(item) {
    if (!item || !item.id) return null;
    if (previews.has(item.id)) return previews.get(item.id);
    const run = (async () => {
      let answer;
      try {
        answer = await api.thumbs(token, [{ id: item.id, t: item.t }], PREVIEW_SIZE);
      } catch {
        return null;
      }
      if (!answer || answer.ok === false) {
        if (answer && answer.error === "auth") failAuth();
        return null;
      }
      const src = (answer.thumbs || {})[item.id];
      return typeof src === "string" && src.startsWith("data:image/") ? src : null;
    })();
    previews.set(item.id, run);
    const src = await run;
    if (!src && previews.get(item.id) === run) previews.delete(item.id);
    return src;
  }

  async function getLink(item) {
    state.error = null;
    let answer;
    try {
      answer = await api.link(token, { id: item.id, t: item.t });
    } catch {
      state.error = "network";
      tick();
      return;
    }
    if (!answer || answer.ok === false) {
      if (answer && answer.error === "auth") {
        failAuth();
        return;
      }
      state.error = (answer && answer.error) || "server";
      tick();
      return;
    }
    state.links.set(item.id, { url: answer.url, expiresAt: answer.expiresAt ?? null });
    tick();
  }

  function logout() {
    token = null;
    dropToken();
    state.view = "login";
    state.busy = false;
    state.error = null;
    state.stack = [];
    resetLists();
    tick();
  }

  return { state, start, login, open, up, more, loadThumbs, preview, getLink, logout };
}
