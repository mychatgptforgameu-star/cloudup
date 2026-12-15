/**
 * CloudUp receiver — Google Apps Script web app.
 *
 * Hands the browser a Drive resumable-upload URL; the browser PUTs the bytes
 * straight to Google Drive. Files land in the deploying owner's Drive:
 * ROOT_FOLDER_NAME / <yyyy-MM-dd> / <sender>.
 *
 * DriveApp.getRootFolder() is referenced in doPost()/ensureFolder() so that the
 * https://www.googleapis.com/auth/drive scope is granted on deploy.
 *
 * Interface (all responses are JSON):
 *   GET                        -> {"ok":true,"app":"cloudup"}
 *   POST {"action":"start", "fileName":..., "mimeType":..., "size":..., "sender":...}
 *     -> {"ok":true,"uploadUrl":"<location>","folder":"<root>/<date>/<sender>"}
 *     -> {"ok":false,"error":"bad_action"|"bad_json"|"bad_size"|"drive_<status>"|"server"}
 *   POST {"action":"backupStart", "device":..., "deviceName":..., "size":...}
 *     -> {"ok":true,"uploadUrl":"<location>","folder":"<root>/สำรองข้อมูล/<folderName>","fileName":...,"pruned":<n>}
 *     -> {"ok":false,"error":"bad_device"|"bad_size"|"drive_<status>"|"server"}
 *   POST {"action":"login", "password":...}
 *     -> {"ok":true,"token":"v1.<expMs>.<sig>","expiresAt":<ms>,"root":<list answer>}
 *        `root` is exactly the answer of the root `list` (S1)
 *     -> {"ok":false,"error":"not_configured"|"locked"|"bad_password"|"server"}
 *   POST {"action":"list", "token":..., "folderId":..., "t":..., "pageToken":...}
 *     -> {"ok":true,"folderId":<id null>,"items":[Item],"nextPageToken":<string null>}
 *     -> {"ok":false,"error":"not_configured"|"auth"|"bad_id"|"bad_page"|"not_found"|"drive_<status>"|"server"}
 *   POST {"action":"thumbs", "token":..., "files":[{"id":...,"t":...} x 1..20], "size":...}
 *     size absent or 320: list mode (1..20 files); size 1200: preview (exactly 1 file)
 *     -> {"ok":true,"thumbs":{"<id>":<data uri or null>}}
 *     -> {"ok":false,"error":"not_configured"|"auth"|"bad_request"|"bad_ids"|"bad_id"|"not_found"|"server"}
 *   POST {"action":"link", "token":..., "id":..., "t":...}
 *     -> {"ok":true,"url":<webContentLink>,"name":<string>,"size":<number null>,"expiresAt":<ms null>}
 *     -> {"ok":false,"error":"not_configured"|"auth"|"bad_id"|"not_found"|"no_download"|"drive_<status>"|"server"}
 *   POST {"action":"search", "token":..., "q":...}
 *     -> {"ok":true,"items":[Item],"more":<bool>}
 *     -> {"ok":false,"error":"not_configured"|"auth"|"bad_query"|"drive_<status>"|"server"}
 *   POST {"action":"rename", "token":..., "items":[{"id":...,"t":...,"name":...} x 1..60]}
 *     -> {"ok":true,"results":[{id,ok:true,name,oldName}|{id,ok:false,error}]}
 *     -> {"ok":false,"error":"not_configured"|"auth"|"bad_items"|"server"}
 */

const ROOT_FOLDER_NAME = "อัปจากมือถือ";
const ALLOWED_ORIGIN = "https://mychatgptforgameu-star.github.io";
const MAX_SIZE = 5 * 1024 * 1024 * 1024;
const DEFAULT_SENDER = "ไม่ระบุชื่อ";
const TZ = "Asia/Bangkok";

const TOKEN_TTL_MS = 2592000000;
const LOGIN_MAX_FAILS = 10;
const LOGIN_WINDOW_SEC = 600;
const PASSWORD_MAX_LEN = 128;
const PAGE_SIZE = 60;
const FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const ID_RE = /^[A-Za-z0-9_-]{10,100}$/;
const THUMB_MAX = 20;
const THUMB_SIZE_LIST = 320;
const THUMB_SIZE_PREVIEW = 1200;
const THUMB_MAX_BYTES = 120000;
const THUMB_PREVIEW_MAX_BYTES = 1500000;
const SHARE_MIN_SEC = 1800;
const SHARE_MAX_SEC = 21600;
const SHARE_BYTES_PER_SEC = 250000;
const SHARE_PAD_SEC = 600;
const SWEEP_GATE_SEC = 300;
const SWEEP_LAZY_MAX = 3;
const SWEEP_TRIGGER_MAX = 100;
const THUMB_HOST_RE = /^https:\/\/[a-z0-9.-]+\.(googleusercontent|google)\.com\//;

const LOGIN_FAIL_KEY = "cloudup.lf";
const SWEEP_KEY = "cloudup.sweep";
const SHARE_PREFIX = "sh_";
const ROOT_ID_KEY = "root_id";
const THUMB_LIST_PREFIX = "th320_";
const CACHE_TTL_SEC = 21600;
const THUMB_CACHE_MAX_CHARS = 95000;
const SEARCH_Q_MAX = 60;
const SEARCH_MAX_ITEMS = 100;
const SEARCH_MAX_FOLDERS = 500;
const SEARCH_MAX_DEPTH = 3;
const SEARCH_GROUP = 30;
const TREE_KEY = "cloudup.tree";
const TREE_TTL_SEC = 300;
const TREE_MAX_CHARS = 90000;
const RENAME_MAX = 60;
const RENAME_NAME_MAX = 120;
const EXT_MAX = 8;

const BACKUP_FOLDER_NAME = "สำรองข้อมูล";
const BACKUP_KEEP = 10;
const BACKUP_MAX_SIZE = 209715200;
const BACKUP_DEVICE_RE = /^[a-f0-9]{32}$/;
const BACKUP_DEFAULT_NAME = "เครื่องนี้";

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return jsonOut({ ok: true, app: "cloudup" });
}

function doPost(e) {
  try {
    let body = null;
    if (e && e.postData && typeof e.postData.contents === "string") {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (err) {
        body = null;
      }
    }
    if (!body || typeof body !== "object") {
      return jsonOut({ ok: false, error: "bad_json" });
    }
    maybeSweep_();
    if (body.action === "start") {
      return handleStart_(body);
    }
    if (body.action === "backupStart") {
      return handleBackupStart_(body);
    }
    if (body.action === "login") {
      return handleLogin_(body);
    }
    if (body.action === "list") {
      return handleList_(body);
    }
    if (body.action === "thumbs") {
      return handleThumbs_(body);
    }
    if (body.action === "link") {
      return handleLink_(body);
    }
    if (body.action === "trash") {
      return handleTrash_(body);
    }
    if (body.action === "search") {
      return handleSearch_(body);
    }
    if (body.action === "rename") {
      return handleRename_(body);
    }
    return jsonOut({ ok: false, error: "bad_action" });
  } catch (err) {
    console.error(err);
    return jsonOut({ ok: false, error: "server" });
  }
}

function handleStart_(body) {
  try {
    const size = body.size;
    if (typeof size !== "number" || !Number.isInteger(size) || size < 0 || size > MAX_SIZE) {
      return jsonOut({ ok: false, error: "bad_size" });
    }

    const fileName = cleanName(body.fileName, 200) || "file";
    const sender = cleanName(body.sender, 40) || DEFAULT_SENDER;
    const mimeType = typeof body.mimeType === "string" && body.mimeType.trim()
      ? body.mimeType.trim()
      : "application/octet-stream";

    const root = ensureFolder(DriveApp.getRootFolder(), ROOT_FOLDER_NAME);
    const dateName = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
    const dateFolder = ensureFolder(root, dateName);
    const senderFolder = ensureFolder(dateFolder, sender);

    const res = UrlFetchApp.fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size",
      {
        method: "post",
        contentType: "application/json; charset=UTF-8",
        headers: {
          Authorization: "Bearer " + ScriptApp.getOAuthToken(),
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(size),
          Origin: ALLOWED_ORIGIN
        },
        payload: JSON.stringify({ name: fileName, parents: [senderFolder.getId()] }),
        muteHttpExceptions: true
      }
    );

    const status = res.getResponseCode();
    if (status !== 200) {
      return jsonOut({ ok: false, error: "drive_" + status });
    }
    const headers = res.getHeaders() || {};
    const location = headers.Location || headers.location;
    if (!location) {
      return jsonOut({ ok: false, error: "drive_" + status });
    }

    return jsonOut({
      ok: true,
      uploadUrl: location,
      folder: ROOT_FOLDER_NAME + "/" + dateName + "/" + sender
    });
  } catch (err) {
    console.error(err);
    return jsonOut({ ok: false, error: "server" });
  }
}

/**
 * Phone backup (no login, like start): one resumable session for a JSON backup
 * in ROOT_FOLDER_NAME / BACKUP_FOLDER_NAME / "<deviceName> · <device[0..6]>".
 * Older backups of the same device beyond BACKUP_KEEP - 1 are trashed first,
 * so at most BACKUP_KEEP live backups remain once the new one is uploaded.
 */
function handleBackupStart_(body) {
  try {
    const device = body.device;
    if (typeof device !== "string" || !BACKUP_DEVICE_RE.test(device)) {
      return jsonOut({ ok: false, error: "bad_device" });
    }
    const size = body.size;
    if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > BACKUP_MAX_SIZE) {
      return jsonOut({ ok: false, error: "bad_size" });
    }

    const deviceName = cleanName(body.deviceName, 40) || BACKUP_DEFAULT_NAME;
    const folderName = deviceName + " · " + device.slice(0, 6);

    const root = ensureFolder(DriveApp.getRootFolder(), ROOT_FOLDER_NAME);
    const backupRoot = ensureFolder(root, BACKUP_FOLDER_NAME);
    const folder = ensureFolder(backupRoot, folderName);

    const pruned = pruneBackups_(device);

    const fileName = "cloudup-backup-" +
      Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd_HHmm") + ".json";

    const res = UrlFetchApp.fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size",
      {
        method: "post",
        contentType: "application/json; charset=UTF-8",
        headers: {
          Authorization: "Bearer " + ScriptApp.getOAuthToken(),
          "X-Upload-Content-Type": "application/json",
          "X-Upload-Content-Length": String(size),
          Origin: ALLOWED_ORIGIN
        },
        payload: JSON.stringify({
          name: fileName,
          parents: [folder.getId()],
          mimeType: "application/json",
          appProperties: { cloudupBackup: device }
        }),
        muteHttpExceptions: true
      }
    );

    const status = res.getResponseCode();
    if (status !== 200) {
      return jsonOut({ ok: false, error: "drive_" + status });
    }
    const headers = res.getHeaders() || {};
    const location = headers.Location || headers.location;
    if (!location) {
      return jsonOut({ ok: false, error: "drive_" + status });
    }

    return jsonOut({
      ok: true,
      uploadUrl: location,
      folder: ROOT_FOLDER_NAME + "/" + BACKUP_FOLDER_NAME + "/" + folderName,
      fileName: fileName,
      pruned: pruned
    });
  } catch (err) {
    console.error(err);
    return jsonOut({ ok: false, error: "server" });
  }
}

/**
 * Trash every backup of `device` after the newest BACKUP_KEEP - 1 files of the
 * Drive list (newest first). Only files returned by the cloudupBackup query are
 * touched. Any failure is logged and never fails the upload request; returns
 * how many files were actually trashed (PATCH answered 200).
 */
function pruneBackups_(device) {
  let pruned = 0;
  try {
    const enc = encodeURIComponent;
    const q = "appProperties has { key='cloudupBackup' and value='" + device +
      "' } and trashed = false";
    const url = DRIVE_API + "/files?q=" + enc(q) +
      "&orderBy=" + enc("createdTime desc") +
      "&fields=" + enc("files(id,createdTime)") +
      "&pageSize=100";
    const res = UrlFetchApp.fetch(url, {
      method: "get",
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    const status = res.getResponseCode();
    if (status !== 200) {
      console.error("backup prune list failed: " + status);
      return 0;
    }
    let data = null;
    try {
      data = JSON.parse(res.getContentText() || "{}");
    } catch (err) {
      data = null;
    }
    const files = data && Array.isArray(data.files) ? data.files : [];
    const extra = files.slice(BACKUP_KEEP - 1);
    for (let i = 0; i < extra.length; i++) {
      const id = extra[i] && extra[i].id;
      if (typeof id !== "string" || !ID_RE.test(id)) {
        continue;
      }
      try {
        const pres = UrlFetchApp.fetch(DRIVE_API + "/files/" + enc(id), {
          method: "patch",
          contentType: "application/json",
          payload: JSON.stringify({ trashed: true }),
          headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
          muteHttpExceptions: true
        });
        if (pres.getResponseCode() === 200) {
          pruned += 1;
        } else {
          console.error("backup prune trash failed: " + pres.getResponseCode());
        }
      } catch (err) {
        console.error(err);
      }
    }
  } catch (err) {
    console.error(err);
  }
  return pruned;
}

function nowMs_() {
  return Date.now();
}

/** The validated CLOUDUP_SECRET, or null. Read at call time; the file may be absent. */
function secret_() {
  if (typeof CLOUDUP_SECRET === "undefined") {
    return null;
  }
  const s = CLOUDUP_SECRET;
  if (!s || s.v !== 1) {
    return null;
  }
  if (typeof s.salt !== "string" || !/^[0-9a-f]{32}$/.test(s.salt)) {
    return null;
  }
  if (typeof s.passHash !== "string" || !/^[0-9a-f]{64}$/.test(s.passHash)) {
    return null;
  }
  if (typeof s.tokenKey !== "string" || !/^[0-9a-f]{64}$/.test(s.tokenKey)) {
    return null;
  }
  return s;
}

/** Signed byte array -> lowercase hex. */
function hex_(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += (((bytes[i] + 256) % 256) + 0x100).toString(16).slice(1);
  }
  return out;
}

function hmacHex_(message, key) {
  return hex_(Utilities.computeHmacSha256Signature(message, key, Utilities.Charset.UTF_8));
}

/** Equal-length string comparison without early exit. */
function safeEqual_(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normPass_(s) {
  return String(s).toLowerCase().replace(/[\s-]+/g, "");
}

function makeToken_(secret, expMs) {
  return "v1." + expMs + "." + hmacHex_("v1." + expMs, secret.tokenKey);
}

function tokenOk_(secret, token) {
  if (typeof token !== "string") {
    return false;
  }
  const m = /^v1\.(\d{13})\.([0-9a-f]{64})$/.exec(token);
  if (!m) {
    return false;
  }
  if (!safeEqual_(hmacHex_("v1." + m[1], secret.tokenKey), m[2])) {
    return false;
  }
  return nowMs_() < Number(m[1]);
}

function ticket_(secret, id) {
  return hmacHex_("id." + id, secret.tokenKey).slice(0, 32);
}

function ticketOk_(secret, id, t) {
  return safeEqual_(ticket_(secret, id), typeof t === "string" ? t : "");
}

function driveGet_(url) {
  return UrlFetchApp.fetch(url, {
    method: "get",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
}

/** C1. */
function handleLogin_(body) {
  const secret = secret_();
  if (!secret) {
    return jsonOut({ ok: false, error: "not_configured" });
  }
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get(LOGIN_FAIL_KEY)) || 0;
  if (n >= LOGIN_MAX_FAILS) {
    return jsonOut({ ok: false, error: "locked" });
  }
  const password = body.password;
  const norm = typeof password === "string" ? normPass_(password) : "";
  const ok = typeof password === "string" &&
    password.length <= PASSWORD_MAX_LEN &&
    norm !== "" &&
    safeEqual_(hmacHex_(norm, secret.salt), secret.passHash);
  if (!ok) {
    cache.put(LOGIN_FAIL_KEY, String(n + 1), LOGIN_WINDOW_SEC);
    return jsonOut({ ok: false, error: "bad_password" });
  }
  const expMs = nowMs_() + TOKEN_TTL_MS;
  let root;
  try {
    root = rootPayload_(secret, null);
  } catch (err) {
    console.error(err);
    root = { ok: false, error: "server" };
  }
  return jsonOut({ ok: true, token: makeToken_(secret, expMs), expiresAt: expMs, root: root });
}

/** Cached root folder id, or null. Never throws. */
function cachedRootId_() {
  try {
    return CacheService.getScriptCache().get(ROOT_ID_KEY) || null;
  } catch (err) {
    return null;
  }
}

/** S2: remember the root folder id for CACHE_TTL_SEC. Never throws. */
function cacheRootId_(id) {
  try {
    CacheService.getScriptCache().put(ROOT_ID_KEY, id, CACHE_TTL_SEC);
  } catch (err) {
    console.error(err);
  }
}

/** S2: forget the cached root folder id. Never throws. */
function forgetRootId_() {
  try {
    CacheService.getScriptCache().remove(ROOT_ID_KEY);
  } catch (err) {
    console.error(err);
  }
}

/**
 * The answer of listing one folder page: `{ payload }` where payload is the
 * list response, plus `status` (the Drive status; 404 makes a cached root id
 * fall back to the lookup).
 */
function listPayload_(secret, id, pageToken) {
  const enc = encodeURIComponent;
  let url = DRIVE_API + "/files?q=" + enc("'" + id + "' in parents and trashed = false") +
    "&orderBy=" + enc("folder,createdTime desc") +
    "&pageSize=" + PAGE_SIZE +
    "&fields=" + enc("nextPageToken,files(id,name,mimeType,size,hasThumbnail,createdTime)");
  if (pageToken !== null) {
    url += "&pageToken=" + enc(pageToken);
  }

  const res = driveGet_(url);
  const status = res.getResponseCode();
  if (status !== 200) {
    return { status: status, payload: { ok: false, error: "drive_" + status } };
  }
  const data = JSON.parse(res.getContentText() || "{}");
  const files = Array.isArray(data.files) ? data.files : [];
  const items = files.map(function (f) {
    const mimeType = typeof f.mimeType === "string" ? f.mimeType : "";
    const folder = mimeType === FOLDER_MIME;
    return {
      id: f.id,
      t: ticket_(secret, f.id),
      name: typeof f.name === "string" ? f.name : "",
      kind: folder ? "folder" : "file",
      mimeType: mimeType,
      size: !folder && f.size !== undefined && f.size !== null && isFinite(Number(f.size))
        ? Number(f.size)
        : null,
      hasThumb: !folder && f.hasThumbnail === true,
      created: typeof f.createdTime === "string" && f.createdTime ? f.createdTime : null
    };
  });
  return {
    status: status,
    payload: {
      ok: true,
      folderId: id,
      items: items,
      nextPageToken: typeof data.nextPageToken === "string" ? data.nextPageToken : null
    }
  };
}

/**
 * S1, S2: the root page. The cached id is tried first; an id that fails to
 * open (404) falls back to the lookup and the key is refreshed. A missing
 * root answers the empty page and is never created.
 */
function rootPayload_(secret, pageToken) {
  const id = cachedRootId_();
  if (id) {
    const cached = listPayload_(secret, id, pageToken);
    if (cached.status !== 404) {
      return cached.payload;
    }
  }
  const it = DriveApp.getRootFolder().getFoldersByName(ROOT_FOLDER_NAME);
  if (!it.hasNext()) {
    if (id) {
      forgetRootId_();
    }
    return { ok: true, folderId: null, items: [], nextPageToken: null };
  }
  const fresh = it.next().getId();
  if (fresh !== id) {
    cacheRootId_(fresh);
  }
  return listPayload_(secret, fresh, pageToken).payload;
}

/** C2, C7-C9. */
function handleList_(body) {
  const secret = secret_();
  if (!secret) {
    return jsonOut({ ok: false, error: "not_configured" });
  }
  if (!tokenOk_(secret, body.token)) {
    return jsonOut({ ok: false, error: "auth" });
  }
  const hasFolder = body.folderId !== undefined && body.folderId !== null;
  if (hasFolder && (typeof body.folderId !== "string" || !ID_RE.test(body.folderId))) {
    return jsonOut({ ok: false, error: "bad_id" });
  }
  const hasPage = body.pageToken !== undefined && body.pageToken !== null;
  if (hasPage && (typeof body.pageToken !== "string" || body.pageToken === "" ||
    body.pageToken.length > 2000)) {
    return jsonOut({ ok: false, error: "bad_page" });
  }
  if (hasFolder && !ticketOk_(secret, body.folderId, body.t)) {
    return jsonOut({ ok: false, error: "not_found" });
  }

  const pageToken = hasPage ? body.pageToken : null;
  if (hasFolder) {
    return jsonOut(listPayload_(secret, body.folderId, pageToken).payload);
  }
  return jsonOut(rootPayload_(secret, pageToken));
}

/** Swap a trailing `=s<digits>` for `=s<size>`, or append it. */
function thumbUrl_(link, size) {
  return link.replace(/=s\d+$/, "") + "=s" + size;
}

/** C3, D9. Thumbnails as data: URIs; every requested id appears in the answer. */
function handleThumbs_(body) {
  const secret = secret_();
  if (!secret) {
    return jsonOut({ ok: false, error: "not_configured" });
  }
  if (!tokenOk_(secret, body.token)) {
    return jsonOut({ ok: false, error: "auth" });
  }
  let size = THUMB_SIZE_LIST;
  if (body.size !== undefined) {
    if (body.size === THUMB_SIZE_LIST) {
      size = THUMB_SIZE_LIST;
    } else if (body.size === THUMB_SIZE_PREVIEW) {
      size = THUMB_SIZE_PREVIEW;
    } else {
      return jsonOut({ ok: false, error: "bad_request" });
    }
  }
  const preview = size === THUMB_SIZE_PREVIEW;
  const files = body.files;
  if (!Array.isArray(files) || files.length < 1 || files.length > THUMB_MAX) {
    return jsonOut({ ok: false, error: "bad_ids" });
  }
  if (preview && files.length !== 1) {
    return jsonOut({ ok: false, error: "bad_request" });
  }
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f || typeof f.id !== "string" || !ID_RE.test(f.id)) {
      return jsonOut({ ok: false, error: "bad_id" });
    }
  }
  for (let i = 0; i < files.length; i++) {
    if (!ticketOk_(secret, files[i].id, files[i].t)) {
      return jsonOut({ ok: false, error: "not_found" });
    }
  }

  const enc = encodeURIComponent;
  const auth = { Authorization: "Bearer " + ScriptApp.getOAuthToken() };
  const values = files.map(function () { return null; });

  // S3: list-size answers come from the script cache when present; only the
  // misses reach Drive. Previews are never cached. The ticket check above runs
  // first, so a cache hit never skips it.
  const cache = CacheService.getScriptCache();
  let hits = {};
  if (!preview) {
    try {
      hits = cache.getAll(files.map(function (f) { return THUMB_LIST_PREFIX + f.id; })) || {};
    } catch (err) {
      hits = {};
    }
  }
  const missing = [];
  for (let i = 0; i < files.length; i++) {
    const hit = hits[THUMB_LIST_PREFIX + files[i].id];
    if (typeof hit === "string" && hit) {
      values[i] = hit;
    } else {
      missing.push(i);
    }
  }

  if (missing.length > 0) {
    const metaRes = UrlFetchApp.fetchAll(missing.map(function (i) {
      return {
        url: DRIVE_API + "/files/" + enc(files[i].id) + "?fields=" + enc("id,thumbnailLink,trashed"),
        method: "get",
        headers: auth,
        muteHttpExceptions: true
      };
    }));

    const wanted = [];
    for (let j = 0; j < missing.length; j++) {
      const i = missing[j];
      const res = metaRes[j];
      if (!res || res.getResponseCode() !== 200) {
        continue;
      }
      let data;
      try {
        data = JSON.parse(res.getContentText() || "{}");
      } catch (err) {
        continue;
      }
      if (!data || data.trashed === true) {
        continue;
      }
      if (typeof data.thumbnailLink !== "string" || !THUMB_HOST_RE.test(data.thumbnailLink)) {
        continue;
      }
      wanted.push({ index: i, url: thumbUrl_(data.thumbnailLink, size) });
    }

    if (wanted.length > 0) {
      const imgRes = UrlFetchApp.fetchAll(wanted.map(function (w) {
        return { url: w.url, method: "get", headers: auth, muteHttpExceptions: true };
      }));
      const puts = {};
      for (let k = 0; k < wanted.length; k++) {
        const res = imgRes[k];
        if (!res || res.getResponseCode() !== 200) {
          continue;
        }
        const headers = res.getHeaders() || {};
        let ct = "";
        for (const h in headers) {
          if (String(h).toLowerCase() === "content-type") {
            ct = headers[h];
            break;
          }
        }
        if (String(ct).split(";")[0].trim().toLowerCase().indexOf("image/") !== 0) {
          continue;
        }
        const bytes = res.getContent();
        if (!bytes || bytes.length > (preview ? THUMB_PREVIEW_MAX_BYTES : THUMB_MAX_BYTES)) {
          continue;
        }
        const value = "data:" + String(ct).split(";")[0].trim().toLowerCase() +
          ";base64," + Utilities.base64Encode(bytes);
        values[wanted[k].index] = value;
        if (!preview && value.length <= THUMB_CACHE_MAX_CHARS) {
          puts[THUMB_LIST_PREFIX + files[wanted[k].index].id] = value;
        }
      }
      if (!preview && Object.keys(puts).length > 0) {
        try {
          cache.putAll(puts, CACHE_TTL_SEC);
        } catch (err) {
          console.error(err);
        }
      }
    }
  }

  const thumbs = {};
  for (let i = 0; i < files.length; i++) {
    thumbs[files[i].id] = values[i];
  }
  return jsonOut({ ok: true, thumbs: thumbs });
}

/** D2: share lifetime in seconds. */
function shareTtlSec_(size) {
  const n = Number(size);
  if (!isFinite(n) || n < 0) {
    return SHARE_MIN_SEC;
  }
  return Math.min(SHARE_MAX_SEC, Math.max(SHARE_MIN_SEC, Math.ceil(n / SHARE_BYTES_PER_SEC) + SHARE_PAD_SEC));
}

/** C4, D1-D3. A ledger entry goes in before the public permission and expires it. */
function handleLink_(body) {
  const secret = secret_();
  if (!secret) {
    return jsonOut({ ok: false, error: "not_configured" });
  }
  if (!tokenOk_(secret, body.token)) {
    return jsonOut({ ok: false, error: "auth" });
  }
  const id = body.id;
  if (typeof id !== "string" || !ID_RE.test(id)) {
    return jsonOut({ ok: false, error: "bad_id" });
  }
  if (!ticketOk_(secret, id, body.t)) {
    return jsonOut({ ok: false, error: "not_found" });
  }

  const enc = encodeURIComponent;
  const res = driveGet_(DRIVE_API + "/files/" + enc(id) + "?fields=" +
    enc("id,name,mimeType,size,trashed,webContentLink,permissions(id,type)"));
  const status = res.getResponseCode();
  if (status === 404) {
    return jsonOut({ ok: false, error: "not_found" });
  }
  if (status !== 200) {
    return jsonOut({ ok: false, error: "drive_" + status });
  }
  let data;
  try {
    data = JSON.parse(res.getContentText() || "{}");
  } catch (err) {
    data = {};
  }
  if (!data || data.trashed === true || data.mimeType === FOLDER_MIME) {
    return jsonOut({ ok: false, error: "not_found" });
  }
  if (typeof data.webContentLink !== "string" || !data.webContentLink) {
    return jsonOut({ ok: false, error: "no_download" });
  }

  let expiresAt = null;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const key = SHARE_PREFIX + id;
    const old = props.getProperty(key);
    const exp = nowMs_() + shareTtlSec_(data.size) * 1000;
    const perms = Array.isArray(data.permissions) ? data.permissions : [];
    let anyone = false;
    for (let i = 0; i < perms.length; i++) {
      if (perms[i] && perms[i].type === "anyone") {
        anyone = true;
        break;
      }
    }
    if (anyone && old === null) {
      expiresAt = null;
    } else if (anyone) {
      const prev = Number(old);
      expiresAt = Math.max(isFinite(prev) ? prev : 0, exp);
      props.setProperty(key, String(expiresAt));
    } else {
      const prev = Number(old);
      const stored = Math.max(isFinite(prev) ? prev : 0, exp);
      props.setProperty(key, String(stored));
      const pres = UrlFetchApp.fetch(DRIVE_API + "/files/" + enc(id) + "/permissions", {
        method: "post",
        contentType: "application/json; charset=UTF-8",
        headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
        payload: '{"role":"reader","type":"anyone","allowFileDiscovery":false}',
        muteHttpExceptions: true
      });
      const ps = pres.getResponseCode();
      if (ps === 200) {
        expiresAt = stored;
      } else {
        if (old === null) {
          props.deleteProperty(key);
        }
        return jsonOut({ ok: false, error: "drive_" + ps });
      }
    }
  } finally {
    lock.releaseLock();
  }

  const sizeNum = data.size !== undefined && data.size !== null && isFinite(Number(data.size))
    ? Number(data.size)
    : null;
  return jsonOut({
    ok: true,
    url: data.webContentLink,
    name: typeof data.name === "string" ? data.name : "",
    size: sizeNum,
    expiresAt: expiresAt
  });
}

/**
 * C5: move one listed file or folder to the Drive trash (recoverable for 30
 * days; a folder takes its contents along). The upload root itself is refused.
 */
function handleTrash_(body) {
  const secret = secret_();
  if (!secret) {
    return jsonOut({ ok: false, error: "not_configured" });
  }
  if (!tokenOk_(secret, body.token)) {
    return jsonOut({ ok: false, error: "auth" });
  }
  const id = body.id;
  if (typeof id !== "string" || !ID_RE.test(id)) {
    return jsonOut({ ok: false, error: "bad_id" });
  }
  if (!ticketOk_(secret, id, body.t)) {
    return jsonOut({ ok: false, error: "not_found" });
  }
  if (id === cachedRootId_()) {
    return jsonOut({ ok: false, error: "not_found" });
  }

  const enc = encodeURIComponent;
  const res = driveGet_(DRIVE_API + "/files/" + enc(id) + "?fields=" +
    enc("id,mimeType,trashed"));
  const status = res.getResponseCode();
  if (status === 404) {
    return jsonOut({ ok: false, error: "not_found" });
  }
  if (status !== 200) {
    return jsonOut({ ok: false, error: "drive_" + status });
  }
  let data;
  try {
    data = JSON.parse(res.getContentText() || "{}");
  } catch (err) {
    data = {};
  }
  if (!data || data.trashed === true) {
    return jsonOut({ ok: false, error: "not_found" });
  }

  const pres = UrlFetchApp.fetch(DRIVE_API + "/files/" + enc(id), {
    method: "patch",
    contentType: "application/json",
    payload: JSON.stringify({ trashed: true }),
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const ps = pres.getResponseCode();
  if (ps === 404) {
    return jsonOut({ ok: false, error: "not_found" });
  }
  if (ps !== 200) {
    return jsonOut({ ok: false, error: "drive_" + ps });
  }

  try {
    PropertiesService.getScriptProperties().deleteProperty(SHARE_PREFIX + id);
  } catch (err) {
    console.error(err);
  }
  return jsonOut({ ok: true, id: id });
}

/** Escape a Drive query string literal: backslash first, then quote. */
function escapeQ_(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/** Root folder id for search: cached id, else the by-name lookup (trashed skipped). */
function searchRootId_() {
  const id = cachedRootId_();
  if (id) {
    return id;
  }
  const it = DriveApp.getRootFolder().getFoldersByName(ROOT_FOLDER_NAME);
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) {
      continue;
    }
    const fresh = f.getId();
    cacheRootId_(fresh);
    return fresh;
  }
  return null;
}

/** The cached folder tree for rootId, or null on miss, bad JSON or another root. */
function readTree_(rootId) {
  try {
    const raw = CacheService.getScriptCache().get(TREE_KEY);
    if (typeof raw !== "string" || !raw) {
      return null;
    }
    const tree = JSON.parse(raw);
    if (!Array.isArray(tree) || tree.length === 0 || !tree[0] || tree[0].id !== rootId) {
      return null;
    }
    return tree;
  } catch (err) {
    return null;
  }
}

/** Cache the tree for TREE_TTL_SEC unless its JSON is over TREE_MAX_CHARS. Never throws. */
function writeTree_(tree) {
  try {
    const raw = JSON.stringify(tree);
    if (raw.length <= TREE_MAX_CHARS) {
      CacheService.getScriptCache().put(TREE_KEY, raw, TREE_TTL_SEC);
    }
  } catch (err) {
    console.error(err);
  }
}

/**
 * BFS the folders under rootId: at most SEARCH_MAX_DEPTH levels, SEARCH_MAX_FOLDERS
 * entries (root included). Returns {ok:true, tree:[{id, path}]} or {ok:false, error}.
 */
function walkTree_(rootId) {
  const enc = encodeURIComponent;
  const tree = [{ id: rootId, path: "" }];
  let level = [{ id: rootId, path: "" }];
  for (let depth = 0; depth < SEARCH_MAX_DEPTH && level.length > 0; depth++) {
    if (tree.length >= SEARCH_MAX_FOLDERS) {
      break;
    }
    const next = [];
    for (let i = 0; i < level.length; i += SEARCH_GROUP) {
      const group = level.slice(i, i + SEARCH_GROUP);
      let pageToken = null;
      do {
        const q = "mimeType = '" + FOLDER_MIME + "' and trashed = false and (" +
          group.map(function (p) { return "'" + p.id + "' in parents"; }).join(" or ") + ")";
        let url = DRIVE_API + "/files?q=" + enc(q) +
          "&fields=" + enc("nextPageToken,files(id,name,parents)") +
          "&pageSize=" + SEARCH_MAX_ITEMS;
        if (pageToken !== null) {
          url += "&pageToken=" + enc(pageToken);
        }
        const res = driveGet_(url);
        const status = res.getResponseCode();
        if (status !== 200) {
          return { ok: false, error: "drive_" + status };
        }
        let data;
        try {
          data = JSON.parse(res.getContentText() || "{}");
        } catch (err) {
          data = {};
        }
        const files = data && Array.isArray(data.files) ? data.files : [];
        for (let j = 0; j < files.length; j++) {
          const f = files[j];
          if (!f || typeof f.id !== "string" || !f.id) {
            continue;
          }
          if (tree.length >= SEARCH_MAX_FOLDERS) {
            break;
          }
          const name = typeof f.name === "string" ? f.name : "";
          let parent = null;
          if (Array.isArray(f.parents)) {
            for (let k = 0; k < group.length; k++) {
              if (f.parents.indexOf(group[k].id) !== -1) {
                parent = group[k];
                break;
              }
            }
          }
          if (!parent) {
            parent = group[0];
          }
          const node = { id: f.id, path: parent.path ? parent.path + " / " + name : name };
          tree.push(node);
          next.push(node);
        }
        pageToken = data && typeof data.nextPageToken === "string" && data.nextPageToken
          ? data.nextPageToken : null;
      } while (pageToken !== null && tree.length < SEARCH_MAX_FOLDERS);
    }
    level = next;
  }
  return { ok: true, tree: tree };
}

/** C6: search file names across the upload tree, newest first, at most 100. */
function handleSearch_(body) {
  try {
    const secret = secret_();
    if (!secret) {
      return jsonOut({ ok: false, error: "not_configured" });
    }
    if (!tokenOk_(secret, body.token)) {
      return jsonOut({ ok: false, error: "auth" });
    }
    const q = typeof body.q === "string" ? body.q.trim() : "";
    if (q.length < 1 || q.length > SEARCH_Q_MAX) {
      return jsonOut({ ok: false, error: "bad_query" });
    }
    const rootId = searchRootId_();
    if (!rootId) {
      return jsonOut({ ok: true, items: [], more: false });
    }
    let tree = readTree_(rootId);
    if (!tree) {
      const walked = walkTree_(rootId);
      if (!walked.ok) {
        return jsonOut({ ok: false, error: walked.error });
      }
      tree = walked.tree;
      writeTree_(tree);
    }
    const paths = {};
    for (let i = 0; i < tree.length; i++) {
      paths[tree[i].id] = typeof tree[i].path === "string" ? tree[i].path : "";
    }

    const enc = encodeURIComponent;
    const esc = escapeQ_(q);
    const all = [];
    let hadMore = false;
    for (let i = 0; i < tree.length; i += SEARCH_GROUP) {
      const group = tree.slice(i, i + SEARCH_GROUP);
      const qs = "(" + group.map(function (p) { return "'" + p.id + "' in parents"; }).join(" or ") +
        ") and name contains '" + esc + "' and trashed = false and mimeType != '" + FOLDER_MIME + "'";
      const url = DRIVE_API + "/files?q=" + enc(qs) +
        "&fields=" + enc("nextPageToken,files(id,name,mimeType,size,hasThumbnail,createdTime,parents)") +
        "&pageSize=" + SEARCH_MAX_ITEMS;
      const res = driveGet_(url);
      const status = res.getResponseCode();
      if (status !== 200) {
        return jsonOut({ ok: false, error: "drive_" + status });
      }
      let data;
      try {
        data = JSON.parse(res.getContentText() || "{}");
      } catch (err) {
        data = {};
      }
      if (data && typeof data.nextPageToken === "string" && data.nextPageToken) {
        hadMore = true;
      }
      const files = data && Array.isArray(data.files) ? data.files : [];
      for (let j = 0; j < files.length; j++) {
        const f = files[j];
        if (!f || typeof f.id !== "string" || !f.id) {
          continue;
        }
        if (f.mimeType === FOLDER_MIME || f.trashed === true) {
          continue;
        }
        let path = "";
        const parents = Array.isArray(f.parents) ? f.parents : [];
        for (let k = 0; k < parents.length; k++) {
          if (Object.prototype.hasOwnProperty.call(paths, parents[k])) {
            path = paths[parents[k]];
            break;
          }
        }
        if (!path && parents.length === 0 && group.length === 1) {
          path = paths[group[0].id] || "";
        }
        all.push({
          id: f.id,
          t: ticket_(secret, f.id),
          name: typeof f.name === "string" ? f.name : "",
          kind: "file",
          mimeType: typeof f.mimeType === "string" ? f.mimeType : "",
          size: f.size !== undefined && f.size !== null && isFinite(Number(f.size))
            ? Number(f.size)
            : null,
          hasThumb: f.hasThumbnail === true,
          created: typeof f.createdTime === "string" && f.createdTime ? f.createdTime : null,
          path: path
        });
      }
    }
    all.sort(function (a, b) {
      const ca = a.created || "";
      const cb = b.created || "";
      if (ca === cb) {
        return 0;
      }
      return ca < cb ? 1 : -1;
    });
    const capped = all.length > SEARCH_MAX_ITEMS;
    const items = capped ? all.slice(0, SEARCH_MAX_ITEMS) : all;
    return jsonOut({ ok: true, items: items, more: capped || hadMore });
  } catch (err) {
    console.error(err);
    return jsonOut({ ok: false, error: "server" });
  }
}

/** Extension of an old name: text after the last ".", only when 1..EXT_MAX chars. */
function extOf_(name) {
  const idx = name.lastIndexOf(".");
  if (idx < 0) {
    return "";
  }
  const ext = name.slice(idx + 1);
  return ext.length >= 1 && ext.length <= EXT_MAX ? ext : "";
}

/** The cleaned new name keeps the old extension unless it already ends with it (any case). */
function keepExt_(clean, oldName) {
  const ext = extOf_(oldName);
  if (!ext) {
    return clean;
  }
  const lowerClean = clean.toLowerCase();
  const lowerExt = ext.toLowerCase();
  if (lowerClean.length >= lowerExt.length &&
    lowerClean.slice(lowerClean.length - lowerExt.length) === lowerExt) {
    return clean;
  }
  return clean + "." + ext;
}

/** Rename one listed file; returns its result entry, never throws. */
function renameOne_(secret, item) {
  if (!item || typeof item !== "object") {
    return { id: null, ok: false, error: "bad_id" };
  }
  const id = item.id;
  if (typeof id !== "string" || !ID_RE.test(id)) {
    return { id: id === undefined ? null : id, ok: false, error: "bad_id" };
  }
  if (id === cachedRootId_()) {
    return { id: id, ok: false, error: "not_found" };
  }
  if (!ticketOk_(secret, id, item.t)) {
    return { id: id, ok: false, error: "not_found" };
  }
  const clean = cleanName(item.name, RENAME_NAME_MAX);
  if (!clean) {
    return { id: id, ok: false, error: "bad_name" };
  }

  const enc = encodeURIComponent;
  const res = driveGet_(DRIVE_API + "/files/" + enc(id) + "?fields=" +
    enc("id,name,mimeType,trashed,appProperties"));
  const status = res.getResponseCode();
  if (status === 404) {
    return { id: id, ok: false, error: "not_found" };
  }
  if (status !== 200) {
    return { id: id, ok: false, error: "drive_" + status };
  }
  let data;
  try {
    data = JSON.parse(res.getContentText() || "{}");
  } catch (err) {
    data = {};
  }
  if (!data || typeof data.name !== "string" || data.trashed === true ||
    data.mimeType === FOLDER_MIME) {
    return { id: id, ok: false, error: "not_found" };
  }
  const oldName = data.name;
  const name = keepExt_(clean, oldName);
  const existing = data.appProperties && typeof data.appProperties.origName === "string"
    ? data.appProperties.origName : "";
  const origName = existing || oldName;

  const pres = UrlFetchApp.fetch(DRIVE_API + "/files/" + enc(id) + "?fields=" + enc("id,name"), {
    method: "patch",
    contentType: "application/json",
    payload: JSON.stringify({ name: name, appProperties: { origName: origName } }),
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const ps = pres.getResponseCode();
  if (ps === 404) {
    return { id: id, ok: false, error: "not_found" };
  }
  if (ps !== 200) {
    return { id: id, ok: false, error: "drive_" + ps };
  }
  return { id: id, ok: true, name: name, oldName: oldName };
}

/** C7: batch rename listed files; per-item results in request order. */
function handleRename_(body) {
  try {
    const secret = secret_();
    if (!secret) {
      return jsonOut({ ok: false, error: "not_configured" });
    }
    if (!tokenOk_(secret, body.token)) {
      return jsonOut({ ok: false, error: "auth" });
    }
    const items = body.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > RENAME_MAX) {
      return jsonOut({ ok: false, error: "bad_items" });
    }
    const results = [];
    for (let i = 0; i < items.length; i++) {
      results.push(renameOne_(secret, items[i]));
    }
    return jsonOut({ ok: true, results: results });
  } catch (err) {
    console.error(err);
    return jsonOut({ ok: false, error: "server" });
  }
}

/** True when a ledger value is due: non-numeric counts as due, like an empty one. */
function shareDue_(value) {
  const n = Number(value);
  return !isFinite(n) || n <= nowMs_();
}

/**
 * D3: revoke the `anyone` permission of the first `max` expired ledger entries.
 * Returns how many entries were removed.
 */
function sweepShares_(max) {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties() || {};
  const due = Object.keys(all).filter(function (key) {
    return key.indexOf(SHARE_PREFIX) === 0 && shareDue_(all[key]);
  }).sort().slice(0, max);
  if (due.length === 0) {
    return 0;
  }

  const enc = encodeURIComponent;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let removed = 0;
  try {
    for (let i = 0; i < due.length; i++) {
      const key = due[i];
      const value = props.getProperty(key);
      if (value === null || value === undefined || !shareDue_(value)) {
        continue;
      }
      const id = key.slice(SHARE_PREFIX.length);
      const res = driveGet_(DRIVE_API + "/files/" + enc(id) + "?fields=" + enc("permissions(id,type)"));
      const status = res.getResponseCode();
      if (status === 404) {
        props.deleteProperty(key);
        removed += 1;
        continue;
      }
      if (status !== 200) {
        continue;
      }
      let data;
      try {
        data = JSON.parse(res.getContentText() || "{}");
      } catch (err) {
        continue;
      }
      const perms = data && Array.isArray(data.permissions) ? data.permissions : [];
      let failed = false;
      for (let j = 0; j < perms.length; j++) {
        const p = perms[j];
        if (!p || p.type !== "anyone" || typeof p.id !== "string") {
          continue;
        }
        const dres = UrlFetchApp.fetch(DRIVE_API + "/files/" + enc(id) + "/permissions/" + enc(p.id), {
          method: "delete",
          headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
          muteHttpExceptions: true
        });
        const ds = dres.getResponseCode();
        if (ds !== 204 && ds !== 404) {
          failed = true;
        }
      }
      if (!failed) {
        props.deleteProperty(key);
        removed += 1;
      }
    }
  } finally {
    lock.releaseLock();
  }
  return removed;
}

/** D3: lazy sweep at most once per SWEEP_GATE_SEC; never breaks the request. */
function maybeSweep_() {
  try {
    const cache = CacheService.getScriptCache();
    if (cache.get(SWEEP_KEY)) {
      return;
    }
    const all = PropertiesService.getScriptProperties().getProperties() || {};
    let some = false;
    const keys = Object.keys(all);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].indexOf(SHARE_PREFIX) === 0 && shareDue_(all[keys[i]])) {
        some = true;
        break;
      }
    }
    if (!some) {
      return;
    }
    cache.put(SWEEP_KEY, "1", SWEEP_GATE_SEC);
    sweepShares_(SWEEP_LAZY_MAX);
  } catch (err) {
    console.error(err);
  }
}

/** Public: the name an editor time-driven trigger calls. */
function sweepShares() {
  return sweepShares_(SWEEP_TRIGGER_MAX);
}

/**
 * Find-or-create the child folder `name` of `parent`, serialized by the script
 * lock so parallel requests do not make duplicates. The lock is always released.
 * A folder in the trash is skipped: an upload must never land in one (the
 * owner can trash a day folder from the app and upload again the same day).
 */
function ensureFolder(parent, name) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const it = parent.getFoldersByName(name);
    while (it.hasNext()) {
      const found = it.next();
      if (!found.isTrashed()) {
        return found;
      }
    }
    return parent.createFolder(name);
  } finally {
    lock.releaseLock();
  }
}

/**
 * String(s) without control chars or / \ : * ? " < > |, trimmed, spaces
 * collapsed, cut to `max` chars. Empty result -> null.
 */
function cleanName(s, max) {
  if (s === null || s === undefined) {
    return null;
  }
  let out = String(s)
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\/\\:*?"<>|]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return out || null;
}
