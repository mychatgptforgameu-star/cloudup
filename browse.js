// browse.js — DOM-free browser model for the "view files / download back" screen.
// Pure module: the server calls (`api`), the storage and the change hook are
// injected, so the whole model runs under `node --test` without a page.

export const TOKEN_KEY = "cloudup.token";
export const LISTS_KEY = "cloudup.lists";
export const THUMBS_KEY = "cloudup.thumbs";
export const HIDDEN_KEY = "cloudup.hidden.v1";
export const MAX_HIDDEN = 2000;
export const MAX_LIST_CACHE = 30;
export const MAX_THUMB_CACHE = 200;
export const THUMB_CACHE_MAX_CHARS = 60000;
export const THUMB_BATCH = 20;
export const THUMB_SIZE = 320;
export const PREVIEW_SIZE = 1200;
// Drive makes video thumbs a while after upload: quiet re-lists of the same
// folder, one per delay, while a listed picture or video still lacks a thumb.
export const RETHUMB_DELAYS = [10000, 20000, 40000, 80000];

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
 * `api` = { login(password), list(token, folder, pageToken), thumbs(token, files, size),
 * link(token, file), trash(token, file) };
 * promises of the server's JSON; a rejection means a network failure.
 * `storage` = { getItem, setItem, removeItem } (localStorage shaped).
 * `onChange` runs after every state change.
 */
export function createBrowser({
  api,
  storage,
  onChange,
  schedule = (fn, ms) => {
    const t = setTimeout(fn, ms);
    if (t && typeof t.unref === "function") t.unref();
  },
}) {
  const state = {
    view: "login",
    busy: false,
    error: null,
    stack: [],
    items: [],
    nextPageToken: null,
    thumbs: new Map(),
    links: new Map(),
    showHidden: false,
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
  // S5: the newest-day prefetch runs once per login.
  let prefetched = false;
  // Index into RETHUMB_DELAYS; resets on every navigation.
  let rethumbTry = 0;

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

  // --- client caches (S4) --------------------------------------------------
  // Listings and list thumbs survive a reload but never a login: both keys are
  // cleared on logout, on login and on an auth error. Storage errors are
  // swallowed, so the screen still works with storage blocked.
  function readMap(key) {
    try {
      const raw = storage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeMap(key, map) {
    try {
      storage.setItem(key, JSON.stringify(map));
    } catch {
      /* quota or private mode: the cache is an extra, not a need */
    }
  }

  /** Re-inserts `key` at the end and drops the oldest entries over `max`. */
  function touchMap(map, key, max) {
    const value = map[key];
    delete map[key];
    map[key] = value;
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length - max; i += 1) delete map[keys[i]];
  }

  function folderKey(folder) {
    return folder && folder.id ? folder.id : "";
  }

  /** The cached listing `{items, nextPageToken}` of a folder, or null. */
  function cachedList(key) {
    const map = readMap(LISTS_KEY);
    const entry = map[key];
    if (!entry || !Array.isArray(entry.items)) return null;
    touchMap(map, key, MAX_LIST_CACHE);
    writeMap(LISTS_KEY, map);
    return { items: entry.items, nextPageToken: entry.nextPageToken || null };
  }

  function cacheList(key, items, nextPageToken) {
    const map = readMap(LISTS_KEY);
    map[key] = { items, nextPageToken: nextPageToken || null };
    touchMap(map, key, MAX_LIST_CACHE);
    writeMap(LISTS_KEY, map);
  }

  function dropCachedList(key) {
    const map = readMap(LISTS_KEY);
    if (!Object.prototype.hasOwnProperty.call(map, key)) return;
    delete map[key];
    writeMap(LISTS_KEY, map);
  }

  // --- hidden rows (this phone only) ---------------------------------------
  // An id list under its own key; it survives a login and applies to every
  // folder, so the screen filters with isHidden() instead of a folder list.
  function readHidden() {
    try {
      const raw = storage.getItem(HIDDEN_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
    } catch {
      return [];
    }
  }

  function writeHidden(ids) {
    try {
      storage.setItem(HIDDEN_KEY, JSON.stringify(ids.slice(-MAX_HIDDEN)));
    } catch {
      /* storage may be blocked */
    }
  }

  function isHidden(id) {
    return readHidden().includes(id);
  }

  function hide(id) {
    const ids = readHidden();
    if (ids.includes(id)) return;
    ids.push(id);
    writeHidden(ids);
    tick();
  }

  function unhide(id) {
    const ids = readHidden().filter((entry) => entry !== id);
    writeHidden(ids);
    tick();
  }

  /** Hidden rows among the current items only. */
  function hiddenCount() {
    const ids = new Set(readHidden());
    return state.items.reduce((n, item) => n + (item && ids.has(item.id) ? 1 : 0), 0);
  }

  function toggleShowHidden() {
    state.showHidden = !state.showHidden;
    tick();
  }

  function cacheThumbs(values) {
    const map = readMap(THUMBS_KEY);
    let any = false;
    for (const id of Object.keys(values)) {
      const value = values[id];
      if (typeof value !== "string" || !value || value.length > THUMB_CACHE_MAX_CHARS) continue;
      map[id] = value;
      touchMap(map, id, MAX_THUMB_CACHE);
      any = true;
    }
    if (any) writeMap(THUMBS_KEY, map);
  }

  /** Puts every cached thumb of `items` into `state.thumbs`. */
  function hydrateThumbs(items) {
    const map = readMap(THUMBS_KEY);
    for (const item of items) {
      const value = item && map[item.id];
      if (typeof value === "string" && !state.thumbs.has(item.id)) state.thumbs.set(item.id, value);
    }
  }

  function clearCaches() {
    try {
      storage.removeItem(LISTS_KEY);
    } catch {
      /* storage may be blocked */
    }
    try {
      storage.removeItem(THUMBS_KEY);
    } catch {
      /* storage may be blocked */
    }
  }

  function resetLists() {
    state.items = [];
    state.nextPageToken = null;
    state.thumbs = new Map();
    state.links = new Map();
    state.showHidden = false;
  }

  function failAuth() {
    token = null;
    dropToken();
    clearCaches();
    prefetched = false;
    rethumbTry = 0;
    state.view = "login";
    state.busy = false;
    state.error = "auth";
    tick();
  }

  /** True when a listed picture or video may still get a thumb on the server. */
  function needsThumb(items) {
    return items.some((item) => {
      if (!item) return false;
      const kind = fileKind(item.mimeType);
      return (kind === "image" || kind === "video") && item.hasThumb !== true;
    });
  }

  /** Plans the next quiet re-list of the open folder while thumbs are missing. */
  function planRethumb(items, mine) {
    if (!needsThumb(items)) {
      rethumbTry = 0;
      return;
    }
    if (rethumbTry >= RETHUMB_DELAYS.length) return;
    const delay = RETHUMB_DELAYS[rethumbTry];
    rethumbTry += 1;
    const key = folderKey(topFolder());
    schedule(() => {
      // Only while this run is still the latest and the list is on screen; a
      // navigation meanwhile makes the timer a no-op.
      if (seq !== mine || state.view !== "list") return;
      if (folderKey(topFolder()) !== key) return;
      loadPage(topFolder(), null, false, true, true);
    }, delay);
  }

  // One list call. `append` adds to the current items (paging) instead of
  // replacing them. `background` is the refresh behind a cached listing: it
  // keeps the view usable, keeps the cache on a network error, re-renders only
  // on a change, and drops the folder's cache entry when it is gone.
  // `quiet` also keeps state.error as it is (the thumb re-list).
  // Resolves to the answer, or null when dropped or failed.
  async function loadPage(folder, pageToken, append, background, quiet) {
    const mine = ++seq;
    if (!background) {
      state.busy = true;
      tick();
    }
    let answer;
    try {
      answer = await api.list(token, folder, pageToken === undefined ? null : pageToken);
    } catch {
      if (mine !== seq) return null;
      state.busy = false;
      if (!background) state.error = "network";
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
      if (background && answer && answer.error === "not_found") dropCachedList(folderKey(folder));
      if (!quiet) state.error = (answer && answer.error) || "server";
      tick();
      return null;
    }
    if (append) {
      state.items = state.items.concat(answer.items || []);
      state.nextPageToken = answer.nextPageToken || null;
      tick();
      return answer;
    }
    const items = answer.items || [];
    const next = answer.nextPageToken || null;
    const changed = !background ||
      JSON.stringify(items) !== JSON.stringify(state.items) ||
      next !== state.nextPageToken;
    if (changed) {
      state.items = items;
      state.nextPageToken = next;
      cacheList(folderKey(folder), items, next);
      tick();
    }
    if (!append) planRethumb(items, mine);
    return answer;
  }

  function topFolder() {
    const top = state.stack[state.stack.length - 1];
    return top ? { id: top.id, t: top.t } : null;
  }

  /**
   * S5: quietly put the listing of `folder` (the newest day) in the cache, once
   * per login. Bypasses the view and the answer guard.
   */
  async function prefetch(folder) {
    if (prefetched || !folder) return;
    prefetched = true;
    let answer;
    try {
      answer = await api.list(token, { id: folder.id, t: folder.t }, null);
    } catch {
      return;
    }
    if (!answer || answer.ok !== true) return;
    cacheList(folder.id, answer.items || [], answer.nextPageToken || null);
  }

  /** First folder of the current items, for S5. */
  function firstFolder() {
    return state.items.find((item) => item && item.kind === "folder") || null;
  }

  /** Shows a cached listing at once (S4); the caller then refreshes it. */
  function showCached(key) {
    const cached = cachedList(key);
    if (!cached) return false;
    state.items = cached.items;
    state.nextPageToken = cached.nextPageToken;
    hydrateThumbs(cached.items);
    tick();
    return true;
  }

  async function start() {
    token = readToken();
    rethumbTry = 0;
    if (!token) {
      state.view = "login";
      tick();
      return;
    }
    state.view = "list";
    state.error = null;
    prefetched = false;
    const fromCache = showCached("");
    if (!fromCache) tick();
    const answer = await loadPage(null, null, false, fromCache);
    if (answer) await prefetch(firstFolder());
  }

  async function login(password) {
    state.busy = true;
    state.error = null;
    rethumbTry = 0;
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
    clearCaches();
    prefetched = false;
    previews.clear();
    state.view = "list";
    state.stack = [];
    state.error = null;
    resetLists();
    const root = answer.root;
    if (root && root.ok === true) {
      // S1: the login answer already holds the root; no second call.
      state.items = root.items || [];
      state.nextPageToken = root.nextPageToken || null;
      cacheList("", state.items, state.nextPageToken);
      tick();
    } else {
      tick();
      await loadPage(null, null, false, false);
    }
    await prefetch(firstFolder());
  }

  async function open(item) {
    state.stack.push({ id: item.id, t: item.t, name: item.name });
    state.error = null;
    rethumbTry = 0;
    resetLists();
    const fromCache = showCached(item.id);
    if (!fromCache) tick();
    await loadPage({ id: item.id, t: item.t }, null, false, fromCache);
  }

  async function up() {
    if (state.stack.length === 0) return false;
    state.stack.pop();
    state.error = null;
    rethumbTry = 0;
    resetLists();
    const top = topFolder();
    const fromCache = showCached(folderKey(top));
    if (!fromCache) tick();
    await loadPage(top, null, false, fromCache);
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
    if (wanted.length === 0) return;
    // S4: cached thumbs render without a call; only the rest is fetched.
    const map = readMap(THUMBS_KEY);
    const missing = [];
    for (const item of wanted) {
      const value = map[item.id];
      if (typeof value === "string") state.thumbs.set(item.id, value);
      else missing.push(item);
    }
    if (state.thumbs.size > 0) tick();
    const mine = seq;
    for (const batch of chunk(missing, THUMB_BATCH)) {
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
      const store = {};
      for (const item of batch) {
        if (Object.prototype.hasOwnProperty.call(got, item.id)) {
          state.thumbs.set(item.id, got[item.id]);
          if (typeof got[item.id] === "string") store[item.id] = got[item.id];
        }
      }
      cacheThumbs(store);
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

  /**
   * Move one file or folder to the Drive trash. The row leaves the list at once (the
   * server takes seconds); a failed answer puts it back where it was.
   * True when the server trashed it.
   */
  async function trash(item) {
    state.error = null;
    const at = state.items.findIndex((entry) => entry.id === item.id);
    const row = at >= 0 ? state.items[at] : null;
    const link = state.links.get(item.id);
    if (row) state.items = state.items.filter((entry) => entry.id !== item.id);
    state.links.delete(item.id);
    tick();
    const putBack = () => {
      if (row && !state.items.some((entry) => entry.id === item.id)) {
        const items = state.items.slice();
        items.splice(Math.min(at, items.length), 0, row);
        state.items = items;
        if (link) state.links.set(item.id, link);
      }
    };
    let answer;
    try {
      answer = await api.trash(token, { id: item.id, t: item.t });
    } catch {
      putBack();
      state.error = "network";
      tick();
      return false;
    }
    if (!answer || answer.ok === false) {
      if (answer && answer.error === "auth") {
        failAuth();
        return false;
      }
      putBack();
      state.error = (answer && answer.error) || "server";
      tick();
      return false;
    }
    dropCachedList(folderKey(topFolder()));
    dropCachedList(item.id); // a trashed folder's own cached listing
    tick();
    return true;
  }

  function logout() {
    token = null;
    seq += 1;
    dropToken();
    clearCaches();
    prefetched = false;
    rethumbTry = 0;
    previews.clear();
    state.view = "login";
    state.busy = false;
    state.error = null;
    state.stack = [];
    resetLists();
    tick();
  }

  return {
    state,
    start,
    login,
    open,
    up,
    more,
    loadThumbs,
    preview,
    getLink,
    trash,
    isHidden,
    hide,
    unhide,
    hiddenCount,
    toggleShowHidden,
    logout,
  };
}
