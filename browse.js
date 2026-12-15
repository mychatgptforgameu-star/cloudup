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
export const VIEW_KEY = "cloudup.view.v1";
export const RENAME_BATCH = 60;
export const MAX_TIDY_FILES = 500;
export const SORT_KEYS = ["newest", "oldest", "name", "size"];
export const TYPE_KEYS = ["all", "image", "video", "doc", "other"];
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
 * Thai type word for a file mime: รูป, วิดีโอ, เสียง, เอกสาร or ไฟล์.
 * Used by the type chips and by the tidy-name rule (CONTRACT.md).
 */
export function typeWord(mime) {
  if (typeof mime !== "string" || !mime) return "ไฟล์";
  const m = mime.toLowerCase();
  if (m.startsWith("image/")) return "รูป";
  if (m.startsWith("video/")) return "วิดีโอ";
  if (m.startsWith("audio/")) return "เสียง";
  if (m === FOLDER_MIME) return "ไฟล์";
  if (
    m === "application/pdf" ||
    m.startsWith("text/") ||
    m.includes("msword") ||
    m.includes("officedocument") ||
    m.includes("opendocument") ||
    m.startsWith("application/vnd.google-apps.")
  ) {
    return "เอกสาร";
  }
  return "ไฟล์";
}

/** Type-chip group of a mime: image, video, doc or other (เสียง + ไฟล์). */
export function typeGroup(mime) {
  const word = typeWord(mime);
  if (word === "รูป") return "image";
  if (word === "วิดีโอ") return "video";
  if (word === "เอกสาร") return "doc";
  return "other";
}

function createdMs(item) {
  if (!item || typeof item.created !== "string" || !item.created) return null;
  const t = Date.parse(item.created);
  return Number.isFinite(t) ? t : null;
}

// Asia/Bangkok is UTC+7 all year (no DST).
function bangkokDate(ms) {
  return new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Lowercased extension of a name (text after the last "."), "" unless 1..8 chars. */
function extOf(name) {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  const ext = name.slice(dot + 1);
  if (ext.length < 1 || ext.length > 8) return "";
  return ext.toLowerCase();
}

const VIEW_CMP = {
  oldest(a, b) {
    const ta = createdMs(a);
    const tb = createdMs(b);
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return ta - tb;
  },
  name(a, b) {
    return String((a && a.name) || "").localeCompare(String((b && b.name) || ""), "th", { numeric: true });
  },
  size(a, b) {
    const sa = a && typeof a.size === "number" && Number.isFinite(a.size) ? a.size : null;
    const sb = b && typeof b.size === "number" && Number.isFinite(b.size) ? b.size : null;
    if (sa === null && sb === null) return 0;
    if (sa === null) return 1;
    if (sb === null) return -1;
    return sb - sa;
  },
};

/**
 * The list as shown under a view `{sort, type}`: folders always first and
 * never removed by the type filter; files filtered by type group and sorted.
 * Returns a new array; the input is not changed.
 */
export function viewItems(items, view) {
  const sort = view && SORT_KEYS.includes(view.sort) ? view.sort : "newest";
  const type = view && TYPE_KEYS.includes(view.type) ? view.type : "all";
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  const folders = [];
  const files = [];
  for (const item of list) {
    if (item.kind === "folder" || item.mimeType === FOLDER_MIME) folders.push(item);
    else if (type === "all" || typeGroup(item.mimeType) === type) files.push(item);
  }
  if (sort !== "newest") {
    const cmp = VIEW_CMP[sort];
    folders.sort(cmp);
    files.sort(cmp);
  }
  return folders.concat(files);
}

/**
 * Instant local filter: case-insensitive name contains, NFC-normalised.
 * Empty text returns every item. Returns a new array.
 */
export function filterItems(items, text) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  const needle = String(text == null ? "" : text).normalize("NFC").toLowerCase();
  if (!needle) return list;
  return list.filter((item) => String(item.name || "").normalize("NFC").toLowerCase().includes(needle));
}

/**
 * Tidy-name targets per CONTRACT.md: `<yyyy-MM-dd>_<type>_<NNN>.<ext>` in
 * created order (null last, then by name), counters per (date, type) from 001,
 * Bangkok date. Returns only the files whose name changes:
 * `[{id, t, name, oldName}]`.
 */
export function tidyNames(items, folderName) {
  const files = (Array.isArray(items) ? items : []).filter(
    (item) => item && item.kind === "file" && typeof item.name === "string",
  );
  if (files.length === 0) return [];
  const ordered = files.slice().sort((a, b) => {
    const ta = createdMs(a);
    const tb = createdMs(b);
    if (ta === null && tb === null) return a.name.localeCompare(b.name, "th");
    if (ta === null) return 1;
    if (tb === null) return -1;
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name, "th");
  });
  const fallback =
    typeof folderName === "string" && /^\d{4}-\d{2}-\d{2}$/.test(folderName) ? folderName : "ไม่ทราบวัน";
  const counters = new Map();
  const out = [];
  for (const item of ordered) {
    const ts = createdMs(item);
    const date = ts === null ? fallback : bangkokDate(ts);
    const word = typeWord(item.mimeType);
    const key = date + "\n" + word;
    const n = (counters.get(key) || 0) + 1;
    counters.set(key, n);
    const ext = extOf(item.name);
    const target = `${date}_${word}_${String(n).padStart(3, "0")}${ext ? "." + ext : ""}`;
    if (target === item.name) continue;
    out.push({ id: item.id, t: item.t, name: target, oldName: item.name });
  }
  return out;
}

/**
 * Build the files-screen model.
 * `api` = { login(password), list(token, folder, pageToken), thumbs(token, files, size),
 * link(token, file), trash(token, file), search(token, q), rename(token, items) };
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
  function readView() {
    let parsed = null;
    try {
      const raw = storage.getItem(VIEW_KEY);
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    const sort = parsed && SORT_KEYS.includes(parsed.sort) ? parsed.sort : "newest";
    const type = parsed && TYPE_KEYS.includes(parsed.type) ? parsed.type : "all";
    return { sort, type };
  }

  const initialView = readView();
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
    sort: initialView.sort,
    type: initialView.type,
    search: null,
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
  // Answer guard for server searches, like `seq` for folder loads.
  let searchSeq = 0;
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

  function writeView() {
    try {
      storage.setItem(VIEW_KEY, JSON.stringify({ sort: state.sort, type: state.type }));
    } catch {
      /* storage may be blocked: the view still applies for this session */
    }
  }

  function resetLists() {
    state.items = [];
    state.nextPageToken = null;
    state.thumbs = new Map();
    state.links = new Map();
    state.showHidden = false;
    searchSeq += 1;
    state.search = null;
  }

  function failAuth() {
    token = null;
    dropToken();
    clearCaches();
    prefetched = false;
    rethumbTry = 0;
    searchSeq += 1;
    state.search = null;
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
    const source = state.search ? state.search.items : state.items;
    const wanted = source.filter(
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
    const sAt = state.search ? state.search.items.findIndex((entry) => entry && entry.id === item.id) : -1;
    const sRow = sAt >= 0 ? state.search.items[sAt] : null;
    const link = state.links.get(item.id);
    if (row) state.items = state.items.filter((entry) => entry.id !== item.id);
    if (sRow) state.search = { ...state.search, items: state.search.items.filter((entry) => entry.id !== item.id) };
    state.links.delete(item.id);
    tick();
    const putBack = () => {
      if (row && !state.items.some((entry) => entry.id === item.id)) {
        const items = state.items.slice();
        items.splice(Math.min(at, items.length), 0, row);
        state.items = items;
        if (link) state.links.set(item.id, link);
      }
      if (sRow && state.search && !state.search.items.some((entry) => entry.id === item.id)) {
        const list = state.search.items.slice();
        list.splice(Math.min(sAt, list.length), 0, sRow);
        state.search = { ...state.search, items: list };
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

  // --- server search --------------------------------------------------------
  // state.search is null or {q, items, more, busy, error}. While it is set
  // the screen shows its items instead of the folder listing.
  async function search(raw) {
    const q = String(raw == null ? "" : raw).trim();
    const mine = ++searchSeq;
    state.error = null;
    if (!q) {
      state.search = null;
      tick();
      return;
    }
    state.search = { q, items: [], more: false, busy: true, error: null };
    tick();
    let answer;
    try {
      answer = await api.search(token, q);
    } catch {
      if (mine !== searchSeq) return;
      state.search = { q, items: [], more: false, busy: false, error: "network" };
      tick();
      return;
    }
    if (mine !== searchSeq) return;
    if (!answer || answer.ok === false) {
      const code = (answer && answer.error) || "server";
      if (code === "auth") {
        failAuth();
        return;
      }
      state.search = { q, items: [], more: false, busy: false, error: code };
      tick();
      return;
    }
    const items = Array.isArray(answer.items) ? answer.items : [];
    hydrateThumbs(items);
    state.search = { q, items, more: answer.more === true, busy: false, error: null };
    tick();
  }

  function clearSearch() {
    if (state.search === null) return;
    searchSeq += 1;
    state.search = null;
    tick();
  }

  // --- organise view (localStorage: cloudup.view.v1) ------------------------
  function setSort(key) {
    if (!SORT_KEYS.includes(key) || state.sort === key) return;
    state.sort = key;
    writeView();
    tick();
  }

  function setType(key) {
    if (!TYPE_KEYS.includes(key) || state.type === key) return;
    state.type = key;
    writeView();
    tick();
  }

  // Loads the remaining pages of the open folder (tidy names) up to `maxFiles`
  // files. Resolves true when every page loaded (or the cap was reached) and
  // false when a page failed or the view changed.
  async function loadMore(maxFiles = MAX_TIDY_FILES) {
    const countFiles = () => state.items.reduce((n, item) => n + (item && item.kind === "file" ? 1 : 0), 0);
    while (state.nextPageToken && state.view === "list" && countFiles() < maxFiles) {
      const before = state.nextPageToken;
      const answer = await loadPage(topFolder(), before, true);
      if (!answer) return false;
      if (state.nextPageToken === before) break;
    }
    return state.view === "list";
  }

  // --- rename (optimistic) ---------------------------------------------------
  // `entries` = [{id, t, name, oldName?}]. Rows change at once; sent in batches
  // of 60; a failed item reverts to its old name and sets state.error.
  // Returns {ok, auth, results, renamed}; renamed lists the successful ones
  // ({id, t, name, oldName}) for the undo action.
  function setNames(updates) {
    const map = new Map(updates.map((entry) => [entry.id, entry.name]));
    if (state.items.some((item) => item && map.has(item.id))) {
      state.items = state.items.map((item) =>
        item && map.has(item.id) && item.name !== map.get(item.id) ? { ...item, name: map.get(item.id) } : item,
      );
    }
    if (state.search && state.search.items.some((item) => item && map.has(item.id))) {
      state.search = {
        ...state.search,
        items: state.search.items.map((item) =>
          item && map.has(item.id) && item.name !== map.get(item.id) ? { ...item, name: map.get(item.id) } : item,
        ),
      };
    }
  }

  async function rename(entries) {
    const list = (Array.isArray(entries) ? entries : []).filter((e) => e && e.id && typeof e.name === "string");
    if (list.length === 0) return { ok: true, auth: false, results: [], renamed: [] };
    state.error = null;
    const current = new Map();
    for (const item of state.items.concat(state.search ? state.search.items : [])) {
      if (item && item.id && !current.has(item.id)) current.set(item.id, item.name);
    }
    const oldNames = new Map();
    for (const entry of list) {
      const fallback = current.has(entry.id) ? current.get(entry.id) : "";
      oldNames.set(entry.id, typeof entry.oldName === "string" ? entry.oldName : fallback);
    }
    setNames(list.map((entry) => ({ id: entry.id, name: entry.name })));
    tick();
    const results = [];
    const renamed = [];
    for (const batch of chunk(list, RENAME_BATCH)) {
      let answer;
      try {
        answer = await api.rename(token, batch.map(({ id, t, name }) => ({ id, t, name })));
      } catch {
        answer = { ok: false, error: "network" };
      }
      if (!answer || answer.ok === false) {
        const code = (answer && answer.error) || "server";
        if (code === "auth") {
          failAuth();
          return { ok: false, auth: true, results, renamed: [] };
        }
        setNames(batch.map((entry) => ({ id: entry.id, name: oldNames.get(entry.id) })));
        state.error = state.error || code;
        for (const entry of batch) {
          const oldName = oldNames.get(entry.id);
          results.push({ id: entry.id, t: entry.t, ok: false, error: code, name: oldName, oldName });
        }
        tick();
        continue;
      }
      const rows = Array.isArray(answer.results) ? answer.results : [];
      batch.forEach((entry, i) => {
        const row = rows[i];
        const oldName = oldNames.get(entry.id);
        if (row && row.ok === true) {
          const finalName = typeof row.name === "string" && row.name ? row.name : entry.name;
          const replyOld = typeof row.oldName === "string" && row.oldName ? row.oldName : oldName;
          if (finalName !== entry.name) setNames([{ id: entry.id, name: finalName }]);
          results.push({ id: entry.id, t: entry.t, ok: true, name: finalName, oldName: replyOld });
          renamed.push({ id: entry.id, t: entry.t, name: finalName, oldName: replyOld });
        } else {
          const code = (row && row.error) || "server";
          setNames([{ id: entry.id, name: oldName }]);
          state.error = state.error || code;
          results.push({ id: entry.id, t: entry.t, ok: false, error: code, name: oldName, oldName });
        }
      });
      tick();
    }
    if (renamed.length > 0) dropCachedList(folderKey(topFolder()));
    tick();
    return { ok: results.every((r) => r.ok), auth: false, results, renamed };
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
    search,
    clearSearch,
    setSort,
    setType,
    loadMore,
    rename,
    isHidden,
    hide,
    unhide,
    hiddenCount,
    toggleShowHidden,
    logout,
  };
}
