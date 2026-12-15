import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(here, "..", "Code.js"), "utf8");

const UPLOAD_URL =
  "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size";
const TOKEN = "TOKEN123";
const ORIGIN = "https://mychatgptforgameu-star.github.io";
const ROOT_NAME = "อัปจากมือถือ";
const DRIVE = "https://www.googleapis.com/drive/v3";
const BEARER = "Bearer " + TOKEN;
const FOLDER_MIME = "application/vnd.google-apps.folder";
const META_FIELDS = encodeURIComponent("id,thumbnailLink,trashed");

const SALT = "00112233445566778899aabbccddeeff";
const TOKEN_KEY = "ab".repeat(32);
const PASSWORD = "test-pass-1234";
const NOW = 1700000000000;
const normTest = (s) => String(s).toLowerCase().replace(/[\s-]+/g, "");
const PASS_HASH = crypto.createHmac("sha256", SALT).update(normTest(PASSWORD), "utf8").digest("hex");
const SECRET_LINE = 'const CLOUDUP_SECRET = Object.freeze({ v: 1, salt: "' + SALT +
  '", passHash: "' + PASS_HASH + '", tokenKey: "' + TOKEN_KEY + '" });';
const ticketOf = (id) =>
  crypto.createHmac("sha256", TOKEN_KEY).update("id." + id, "utf8").digest("hex").slice(0, 32);

function setup(prelude = SECRET_LINE) {
  const folders = [];
  const hash = new Map();
  const created = [];
  const fetchCalls = [];
  const consoleErrors = [];
  const lock = { waits: [], released: 0 };
  const cachePuts = [];
  const cacheMap = new Map();
  const props = new Map();
  const propWrites = [];
  const fileRoutes = new Map();
  const patchRoutes = new Map();
  const patchLog = [];
  const thumbRoutes = new Map();
  const permLog = [];
  const formatCalls = [];
  const state = {
    patchThrows: false,
    propDelThrows: false,
    lockThrows: false,
    createThrows: false,
    respond: null,
    driveList: new Map(),
    nowMs: NOW,
    permStatus: 200,
    permThrows: false,
    delStatus: 204,
    propGetsThrow: false,
    driveQuery: null,
    backupList: { status: 200, body: { files: [] } },
    backupListThrows: false,
    formatDate: null
  };
  const out = { text: null };

  function resOf(status, body, headers, bytes) {
    return {
      getResponseCode: () => status,
      getContentText: () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
      getHeaders: () => headers || {},
      getContent: () => bytes || []
    };
  }

  function makeFolder(id, name, parentId) {
    return {
      id,
      name,
      parentId,
      getId: () => id,
      getName: () => name,
      trashed: false,
      isTrashed() {
        return this.trashed;
      },
      getFoldersByName(n) {
        const list = [];
        for (const f of folders) {
          if (f.name === n && f.parentId === id) list.push(f);
        }
        let i = 0;
        return { hasNext: () => i < list.length, next: () => list[i++] };
      },
      createFolder(n) {
        if (state.createThrows) throw new Error("create failed");
        const f = makeFolder("f" + String(folders.length).padStart(10, "0"), n, id);
        folders.push(f);
        created.push(f);
        return f;
      }
    };
  }

  const root = makeFolder("root", "My Drive", null);
  folders.push(root);

  const sandbox = {
    DriveApp: {
      getRootFolder: () => root
    },
    UrlFetchApp: {
      fetch(url, opts) {
        fetchCalls.push({ url, opts });
        if (state.respond) return state.respond(url, opts);
        if (url.indexOf("https://www.googleapis.com/drive/v3/") === 0) {
          const method = (opts && opts.method) || "get";
          if (state.driveQuery) {
            const hit = state.driveQuery(url, opts);
            if (hit) return hit;
          }
          const permM = /\/files\/([^/?]+)\/permissions(?:\/([^/?]+))?/.exec(url);
          if (permM) {
            const fileId = decodeURIComponent(permM[1]);
            if (permM[2]) {
              permLog.push({ kind: "delete", id: fileId, permId: decodeURIComponent(permM[2]) });
              return resOf(state.delStatus, {});
            }
            if (state.permThrows) throw new Error("perm failed");
            permLog.push({
              kind: "create",
              id: fileId,
              payload: opts && opts.payload,
              contentType: opts && opts.contentType,
              headers: (opts && opts.headers) || {},
              propsAtPost: new Map(props)
            });
            return resOf(state.permStatus, { id: "anyonePerm1", type: "anyone" });
          }
          const patchM = /\/files\/([^/?]+)(?:\?|$)/.exec(url);
          if (patchM && method === "patch") {
            const fileId = decodeURIComponent(patchM[1]);
            patchLog.push({
              id: fileId,
              payload: opts && opts.payload,
              contentType: opts && opts.contentType,
              headers: (opts && opts.headers) || {}
            });
            if (state.patchThrows) throw new Error("patch failed");
            const entry = patchRoutes.get(fileId) || { status: 200, body: { id: fileId, trashed: true } };
            return resOf(entry.status, entry.body);
          }
          const fileM = /\/files\/([^/?]+)\?/.exec(url);
          if (fileM) {
            const entry = fileRoutes.get(decodeURIComponent(fileM[1])) || { status: 404, body: {} };
            return resOf(entry.status, entry.body, entry.headers, entry.bytes);
          }
          const decodedUrl = decodeURIComponent(url);
          if (decodedUrl.indexOf("/files?q=") !== -1 &&
              decodedUrl.indexOf("appProperties has { key='cloudupBackup'") !== -1) {
            if (state.backupListThrows) throw new Error("backup list failed");
            const entry = state.backupList || { status: 200, body: { files: [] } };
            return resOf(entry.status, entry.body, entry.headers);
          }
          const m = /'([^']+)' in parents/.exec(decodedUrl);
          const entry = state.driveList.get(m ? m[1] : "") || { status: 200, body: { files: [] } };
          return resOf(entry.status, entry.body);
        }
        if (thumbRoutes.has(url)) {
          const t = thumbRoutes.get(url);
          return resOf(t.status, "", t.headers, t.bytes);
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({ Location: "https://upload.test/LOC1" })
        };
      },
      fetchAll(reqs) {
        return reqs.map((r) => sandbox.UrlFetchApp.fetch(r.url, r));
      }
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        getAll: (keys) => {
          const hit = {};
          for (const k of keys) {
            if (cacheMap.has(k)) hit[k] = cacheMap.get(k);
          }
          return hit;
        },
        put(k, v, ttl) {
          cachePuts.push({ key: k, value: v, ttl });
          cacheMap.set(k, v);
        },
        putAll(values, ttl) {
          for (const k of Object.keys(values)) {
            cachePuts.push({ key: k, value: values[k], ttl });
            cacheMap.set(k, values[k]);
          }
        },
        remove: (k) => cacheMap.delete(k)
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => {
          props.set(k, String(v));
          propWrites.push({ key: k, value: String(v) });
        },
        deleteProperty: (k) => {
          if (state.propDelThrows) throw new Error("props failed");
          props.delete(k);
        },
        getProperties: () => {
          if (state.propGetsThrow) throw new Error("props failed");
          return Object.fromEntries(props);
        }
      })
    },
    ScriptApp: { getOAuthToken: () => TOKEN },
    LockService: {
      getScriptLock: () => ({
        waitLock(ms) {
          lock.waits.push(ms);
          if (state.lockThrows) throw new Error("lock timeout");
        },
        releaseLock() {
          lock.released += 1;
        }
      })
    },
    ContentService: {
      createTextOutput(text) {
        out.text = text;
        return {
          _text: text,
          mimeType: null,
          setMimeType(m) {
            this.mimeType = m;
            return this;
          },
          getMimeType() {
            return this.mimeType;
          }
        };
      },
      MimeType: { JSON: "application/json" }
    },
    Utilities: {
      formatDate: (date, tz, fmt) => {
        formatCalls.push({ date, tz, fmt });
        if (state.formatDate) return state.formatDate(date, tz, fmt);
        return "2026-12-12";
      },
      computeHmacSha256Signature(value, key) {
        const dig = crypto.createHmac("sha256", key).update(String(value), "utf8").digest();
        return Array.from(dig, (b) => (b > 127 ? b - 256 : b));
      },
      base64Encode(bytes) {
        return Buffer.from(Array.from(bytes, (b) => b & 255)).toString("base64");
      },
      Charset: { UTF_8: "UTF-8" }
    },
    console: {
      error: (m) => consoleErrors.push(String(m)),
      log: () => {}
    }
  };
  vm.createContext(sandbox);
  if (prelude) {
    vm.runInContext(prelude, sandbox, { filename: "secret.js" });
  }
  vm.runInContext(code, sandbox, { filename: "Code.js" });
  sandbox.nowMs_ = () => state.nowMs;

  function post(body) {
    const e = body === undefined ? undefined : { postData: { contents: JSON.stringify(body) } };
    const res = sandbox.doPost(e);
    return { text: out.text, body: JSON.parse(out.text), res };
  }

  function seed(parentId, name) {
    const f = makeFolder("s" + String(folders.length).padStart(10, "0"), name, parentId);
    folders.push(f);
    return f;
  }

  function login(password) {
    return post({ action: "login", password });
  }

  function token() {
    return login(PASSWORD).body.token;
  }

  function list(over = {}) {
    return post({ action: "list", token: token(), ...over });
  }

  function driveAnswer(parentId, status, body) {
    state.driveList.set(parentId, { status, body });
  }

  function seedRoot() {
    return seed("root", ROOT_NAME);
  }

  function fileOf(id, over = {}) {
    fileRoutes.set(id, {
      status: 200,
      body: {
        id,
        name: "x.jpg",
        mimeType: "image/jpeg",
        size: "100",
        trashed: false,
        webContentLink: "https://drive.google.com/uc?id=" + id,
        permissions: [],
        ...over
      }
    });
  }

  function fileStatus(id, status, body = {}) {
    fileRoutes.set(id, { status, body });
  }

  function thumb(url, over = {}) {
    thumbRoutes.set(url, { status: 200, headers: { "Content-Type": "image/jpeg" }, bytes: [1, 2, 3], ...over });
  }

  function postThumbs(entries) {
    return post({ action: "thumbs", token: token(), files: entries });
  }

  function postLink(id, t) {
    return post({ action: "link", token: token(), id, t });
  }

  function postTrash(id, t) {
    return post({ action: "trash", token: token(), id, t });
  }

  function patchStatus(id, status, body = {}) {
    patchRoutes.set(id, { status, body });
  }

  function postSearch(q, over = {}) {
    return post({ action: "search", token: token(), q, ...over });
  }

  function postRename(items, over = {}) {
    return post({ action: "rename", token: token(), items, ...over });
  }

  return {
    ctx: sandbox,
    hash,
    post,
    seed,
    login,
    token,
    list,
    driveAnswer,
    seedRoot,
    created,
    fetchCalls,
    consoleErrors,
    lock,
    state,
    cachePuts,
    cacheMap,
    props,
    propWrites,
    fileRoutes,
    thumbRoutes,
    permLog,
    formatCalls,
    fileOf,
    fileStatus,
    patchRoutes,
    patchLog,
    thumb,
    postThumbs,
    postLink,
    postTrash,
    patchStatus,
    postSearch,
    postRename,
    resOf
  };
}

const okBody = (over = {}) => ({
  action: "start",
  fileName: "a.txt",
  mimeType: "text/plain",
  size: 5,
  sender: "annis",
  ...over
});

test("doGet returns the app marker", () => {
  const h = setup();
  const body = JSON.parse(h.ctx.doGet({})._text);
  assert.deepEqual(body, { ok: true, app: "cloudup" });
});

test("happy path returns uploadUrl and folder, calls Drive resumable endpoint correctly", () => {
  const h = setup();
  const r = h.post(okBody({ fileName: "a/b:c.txt" }));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.uploadUrl, "https://upload.test/LOC1");
  assert.equal(r.body.folder, "อัปจากมือถือ/2026-12-12/annis");
  assert.equal(h.fetchCalls.length, 1);
  const call = h.fetchCalls[0];
  assert.equal(call.url, UPLOAD_URL);
  assert.equal(call.opts.method, "post");
  assert.equal(call.opts.contentType, "application/json; charset=UTF-8");
  assert.equal(call.opts.headers.Authorization, "Bearer " + TOKEN);
  assert.equal(call.opts.headers["X-Upload-Content-Type"], "text/plain");
  assert.equal(call.opts.headers["X-Upload-Content-Length"], "5");
  assert.equal(call.opts.headers.Origin, ORIGIN);
  assert.equal(call.opts.muteHttpExceptions, true);
  const payload = JSON.parse(call.opts.payload);
  assert.equal(payload.name, "abc.txt");
  assert.deepEqual(payload.parents, [h.created[2].id]);
});

test("response is JSON mime-typed text", () => {
  const h = setup();
  const r = h.post(okBody());
  assert.equal(r.res.getMimeType(), "application/json");
  assert.equal(typeof r.text, "string");
});

test("lock is waited on and released for each folder lookup", () => {
  const h = setup();
  h.post(okBody());
  assert.deepEqual(h.lock.waits, [20000, 20000, 20000]);
  assert.equal(h.lock.released, 3);
});

test("folders are created once, then reused on a second call", () => {
  const h = setup();
  h.post(okBody());
  assert.equal(h.created.length, 3);
  h.post(okBody());
  assert.equal(h.created.length, 3);
  assert.deepEqual(
    JSON.parse(h.fetchCalls[1].opts.payload).parents,
    [h.created[2].id]
  );
});

test("a day folder in the trash is skipped: the next upload makes a fresh one", () => {
  const h = setup();
  h.post(okBody());
  assert.equal(h.created.length, 3);
  const oldDay = h.created[1];
  const oldSender = h.created[2];
  oldDay.trashed = true;
  h.post(okBody());
  assert.equal(h.created.length, 5, "a new day folder and a new sender folder");
  assert.equal(h.created[3].name, oldDay.name);
  assert.notEqual(h.created[3].id, oldDay.id);
  assert.equal(h.created[4].parentId, h.created[3].id);
  assert.deepEqual(JSON.parse(h.fetchCalls[1].opts.payload).parents, [h.created[4].id]);
  assert.notEqual(h.created[4].id, oldSender.id);
});

test("existing folders are found and not recreated", () => {
  const h = setup();
  const rootFolder = h.seed("root", "อัปจากมือถือ");
  const dateFolder = h.seed(rootFolder.id, "2026-12-12");
  const senderFolder = h.seed(dateFolder.id, "annis");
  const r = h.post(okBody());
  assert.equal(h.created.length, 0);
  assert.deepEqual(JSON.parse(h.fetchCalls[0].opts.payload).parents, [senderFolder.id]);
  assert.equal(r.body.folder, "อัปจากมือถือ/2026-12-12/annis");
});

test("missing event is bad_json", () => {
  const h = setup();
  assert.deepEqual(h.post(undefined).body, { ok: false, error: "bad_json" });
});

test("missing postData is bad_json", () => {
  const h = setup();
  const res = h.ctx.doPost({});
  assert.deepEqual(JSON.parse(res._text), { ok: false, error: "bad_json" });
});

test("malformed JSON is bad_json", () => {
  const h = setup();
  const res = h.ctx.doPost({ postData: { contents: "{nope" } });
  assert.deepEqual(JSON.parse(res._text), { ok: false, error: "bad_json" });
});

test("wrong action is bad_action", () => {
  const h = setup();
  assert.deepEqual(h.post(okBody({ action: "nope" })).body, { ok: false, error: "bad_action" });
  assert.equal(h.fetchCalls.length, 0);
});

test("negative size is bad_size", () => {
  const h = setup();
  assert.deepEqual(h.post(okBody({ size: -1 })).body, { ok: false, error: "bad_size" });
});

test("non-integer size is bad_size", () => {
  const h = setup();
  assert.deepEqual(h.post(okBody({ size: 1.5 })).body, { ok: false, error: "bad_size" });
});

test("size over MAX_SIZE is bad_size", () => {
  const h = setup();
  assert.deepEqual(
    h.post(okBody({ size: 5 * 1024 * 1024 * 1024 + 1 })).body,
    { ok: false, error: "bad_size" }
  );
});

test("numeric string size is rejected", () => {
  const h = setup();
  assert.deepEqual(h.post(okBody({ size: "5" })).body, { ok: false, error: "bad_size" });
});

test("missing mimeType defaults to application/octet-stream", () => {
  const h = setup();
  const b = okBody();
  delete b.mimeType;
  h.post(b);
  assert.equal(h.fetchCalls[0].opts.headers["X-Upload-Content-Type"], "application/octet-stream");
});

test("missing sender uses the default sender folder", () => {
  const h = setup();
  const b = okBody();
  delete b.sender;
  const r = h.post(b);
  assert.equal(r.body.folder, "อัปจากมือถือ/2026-12-12/ไม่ระบุชื่อ");
  assert.deepEqual(JSON.parse(h.fetchCalls[0].opts.payload).parents, [h.created[2].id]);
});

test("sender is cleaned and cut to 40 chars", () => {
  const h = setup();
  h.post(okBody({ sender: "a/b:c" }));
  assert.equal(h.fetchCalls[0].opts.headers.Origin, ORIGIN);
  assert.match(h.fetchCalls[0].opts.payload, /"parents":/);
  const createdNames = h.created.map((f) => f.name);
  assert.ok(createdNames.includes("abc"));

  const h2 = setup();
  h2.post(okBody({ sender: "y".repeat(50) }));
  assert.ok(h2.created.map((f) => f.name).includes("y".repeat(40)));
});

test("fileName is cleaned; empty fallback is file", () => {
  const h = setup();
  h.post(okBody({ fileName: "report 2026/v1:fina*l.pdf" }));
  assert.equal(
    JSON.parse(h.fetchCalls[0].opts.payload).name,
    "report 2026v1final.pdf"
  );

  const h2 = setup();
  h2.post(okBody({ fileName: "///" }));
  assert.equal(JSON.parse(h2.fetchCalls[0].opts.payload).name, "file");

  const h3 = setup();
  const b = okBody();
  delete b.fileName;
  h3.post(b);
  assert.equal(JSON.parse(h3.fetchCalls[0].opts.payload).name, "file");
});

test("Drive non-200 yields drive_<status>", () => {
  const h = setup();
  h.state.respond = () => ({ getResponseCode: () => 403, getHeaders: () => ({}) });
  assert.deepEqual(h.post(okBody()).body, { ok: false, error: "drive_403" });
});

test("lowercase location header is accepted", () => {
  const h = setup();
  h.state.respond = () => ({
    getResponseCode: () => 200,
    getHeaders: () => ({ location: "https://upload.test/LOW" })
  });
  const r = h.post(okBody());
  assert.equal(r.body.ok, true);
  assert.equal(r.body.uploadUrl, "https://upload.test/LOW");
});

test("a thrown error yields server and leaks no token", () => {
  const h = setup();
  h.state.respond = () => {
    throw new Error("boom");
  };
  const r = h.post(okBody());
  assert.deepEqual(r.body, { ok: false, error: "server" });
  assert.ok(!r.text.includes(TOKEN));
  assert.ok(!r.text.includes("boom"));
  assert.equal(h.consoleErrors.length, 1);
});

test("tab and control chars are stripped from names", () => {
  const h = setup();
  h.post(okBody({ fileName: "a\tb\u0007c.txt" }));
  assert.equal(JSON.parse(h.fetchCalls[0].opts.payload).name, "abc.txt");
});

test("lock is released when folder creation throws", () => {
  const h = setup();
  h.state.createThrows = true;
  assert.deepEqual(h.post(okBody()).body, { ok: false, error: "server" });
  assert.equal(h.lock.released, 1);
});

test("lock wait timeout yields server", () => {
  const h = setup();
  h.state.lockThrows = true;
  assert.deepEqual(h.post(okBody()).body, { ok: false, error: "server" });
  assert.equal(h.fetchCalls.length, 0);
});

// --- login / token (A1) ---

test("L1 login with the password answers a v1 token expiring in 30 days", () => {
  const h = setup();
  const b = h.login(PASSWORD).body;
  assert.equal(b.ok, true);
  assert.match(b.token, /^v1\.\d{13}\.[0-9a-f]{64}$/);
  assert.equal(b.expiresAt, NOW + 2592000000);
});

test("L2 login normalises case, spaces and dashes", () => {
  const h = setup();
  assert.equal(h.login("TEST-pass 1234").body.ok, true);
});

test("L3 wrong password is bad_password and counts one failure with TTL 600", () => {
  const h = setup();
  assert.deepEqual(h.login("wrong").body, { ok: false, error: "bad_password" });
  assert.deepEqual(h.cachePuts, [{ key: "cloudup.lf", value: "1", ttl: 600 }]);
});

test("L4 short password and missing password are bad_password", () => {
  const h = setup();
  assert.deepEqual(h.login("123").body, { ok: false, error: "bad_password" });
  assert.deepEqual(h.post({ action: "login" }).body, { ok: false, error: "bad_password" });
});

test("L5 ten failures lock the login until the window passes", () => {
  const h = setup();
  for (let i = 0; i < 10; i += 1) h.login("wrong");
  assert.deepEqual(h.login(PASSWORD).body, { ok: false, error: "locked" });
  assert.equal(h.cacheMap.get("cloudup.lf"), "10");
});

test("L6 nine failures still let the right password in", () => {
  const h = setup();
  for (let i = 0; i < 9; i += 1) h.login("wrong");
  assert.equal(h.login(PASSWORD).body.ok, true);
});

test("L7 without a secret login and list are not_configured", () => {
  const h = setup("");
  assert.deepEqual(h.login(PASSWORD).body, { ok: false, error: "not_configured" });
  assert.deepEqual(h.post({ action: "list", token: "x" }).body, { ok: false, error: "not_configured" });
});

test("L8 a 129-character password is bad_password and counted", () => {
  const h = setup();
  assert.deepEqual(h.login(PASSWORD + "y".repeat(129 - PASSWORD.length)).body,
    { ok: false, error: "bad_password" });
  assert.equal(h.cacheMap.get("cloudup.lf"), "1");
});

// --- token checks (A1) ---

test("T1 list without a token is auth", () => {
  const h = setup();
  assert.deepEqual(h.post({ action: "list" }).body, { ok: false, error: "auth" });
});

test("T2 a flipped signature is auth", () => {
  const h = setup();
  const t = h.token();
  const flipped = t.slice(0, -1) + (t.endsWith("0") ? "1" : "0");
  assert.deepEqual(h.post({ action: "list", token: flipped }).body, { ok: false, error: "auth" });
});

test("T3 the token works one ms before expiry and not at expiry", () => {
  const h = setup();
  const t = h.token();
  h.state.nowMs = NOW + 2592000000 - 1;
  assert.equal(h.post({ action: "list", token: t }).body.ok, true);
  h.state.nowMs = NOW + 2592000000;
  assert.deepEqual(h.post({ action: "list", token: t }).body, { ok: false, error: "auth" });
});

test("T4 changed expiry digits with the old signature are auth", () => {
  const h = setup();
  const t = h.token();
  const m = /^v1\.(\d{13})\./.exec(t);
  const other = String(Number(m[1]) + 1).padStart(13, "0");
  assert.deepEqual(h.post({ action: "list", token: t.replace(m[1], other) }).body,
    { ok: false, error: "auth" });
});

test("T5 empty, short, numeric and v2 tokens are auth", () => {
  const h = setup();
  const t = h.token();
  const bad = ["", "v1.abc.def", 123, "v2." + t.slice(3)];
  for (const b of bad) {
    assert.deepEqual(h.post({ action: "list", token: b }).body, { ok: false, error: "auth" });
  }
});

// --- list (A1) ---

test("S1 a missing root folder answers the empty page without creating", () => {
  const h = setup();
  assert.deepEqual(h.list().body, { ok: true, folderId: null, items: [], nextPageToken: null });
  assert.equal(h.created.length, 0);
  assert.equal(h.lock.waits.length, 0);
  assert.equal(h.fetchCalls.length, 0);
});

test("S2 the root lists its folders with tickets and the right Drive query", () => {
  const h = setup();
  const root = h.seedRoot();
  const one = h.seed(root.id, "b-folder");
  const two = h.seed(root.id, "a-folder");
  h.driveAnswer(root.id, 200, {
    files: [
      { id: "AAAAAAAAAA", name: "b-folder", mimeType: "application/vnd.google-apps.folder" },
      { id: "BBBBBBBBBB", name: "a-folder", mimeType: "application/vnd.google-apps.folder" }
    ]
  });
  const b = h.list().body;
  assert.equal(b.ok, true);
  assert.equal(b.folderId, root.id);
  assert.equal(b.items.length, 2);
  assert.deepEqual(b.items.map((i) => i.kind), ["folder", "folder"]);
  assert.equal(b.items[0].t, ticketOf("AAAAAAAAAA"));
  assert.equal(b.items[1].t, ticketOf("BBBBBBBBBB"));
  assert.match(b.items[0].t, /^[0-9a-f]{32}$/);
  assert.equal(b.items[0].size, null);
  assert.equal(b.items[0].hasThumb, false);
  assert.equal(b.items[0].name, "b-folder");
  assert.equal(b.items[0].mimeType, "application/vnd.google-apps.folder");
  const url = decodeURIComponent(h.fetchCalls[0].url);
  assert.ok(url.includes("q='" + root.id + "' in parents and trashed = false"));
  assert.ok(url.includes("orderBy=folder,createdTime desc"));
  assert.ok(url.includes("pageSize=60"));
  assert.ok(url.includes("fields=nextPageToken,files(id,name,mimeType,size,hasThumbnail,createdTime)"));
  assert.equal(h.fetchCalls[0].opts.headers.Authorization, "Bearer " + TOKEN);
  assert.ok(one.getId() && two.getId());
});

test("S3 file rows carry numeric size or null and the thumbnail flag", () => {
  const h = setup();
  const folder = h.seed("root", "2026-12-12");
  h.driveAnswer(folder.id, 200, {
    files: [
      { id: "CCCCCCCCCC", name: "a.jpg", mimeType: "image/jpeg", size: "5242880", hasThumbnail: true },
      { id: "DDDDDDDDDD", name: "b.pdf", mimeType: "application/pdf" }
    ]
  });
  const b = h.post({ action: "list", token: h.token(), folderId: folder.id, t: ticketOf(folder.id) }).body;
  assert.equal(b.ok, true);
  assert.equal(b.items[0].size, 5242880);
  assert.equal(b.items[1].size, null);
  assert.equal(b.items[0].hasThumb, true);
  assert.equal(b.items[1].hasThumb, false);
  assert.deepEqual(b.items.map((i) => i.kind), ["file", "file"]);
});

test("S4 a folder id with a wrong ticket is not_found without a fetch", () => {
  const h = setup();
  const b = h.post({ action: "list", token: h.token(), folderId: "AAAAAAAAAA", t: "0".repeat(32) }).body;
  assert.deepEqual(b, { ok: false, error: "not_found" });
  assert.equal(h.fetchCalls.length, 0);
});

test("S5 bad folder ids are bad_id", () => {
  const h = setup();
  for (const id of ["a/b", "", 5]) {
    assert.deepEqual(h.post({ action: "list", token: h.token(), folderId: id }).body,
      { ok: false, error: "bad_id" });
  }
});

test("S6 nextPageToken is passed back and returned", () => {
  const h = setup();
  const root = h.seedRoot();
  h.driveAnswer(root.id, 200, { files: [], nextPageToken: "P2" });
  const b = h.list().body;
  assert.equal(b.nextPageToken, "P2");
  h.list({ pageToken: "P2" });
  assert.ok(h.fetchCalls[h.fetchCalls.length - 1].url.includes("pageToken=P2"));
});

test("S7 bad page tokens are bad_page", () => {
  const h = setup();
  for (const p of [7, "x".repeat(2001)]) {
    assert.deepEqual(h.post({ action: "list", token: h.token(), pageToken: p }).body,
      { ok: false, error: "bad_page" });
  }
});

test("S8 a Drive 500 is drive_500", () => {
  const h = setup();
  const root = h.seedRoot();
  h.driveAnswer(root.id, 500, {});
  assert.deepEqual(h.list().body, { ok: false, error: "drive_500" });
});

// --- thumbs (A2) ---

test("N1 thumbs and link without a secret are not_configured", () => {
  const h = setup("");
  assert.deepEqual(
    h.post({ action: "thumbs", token: "x", files: [{ id: "FILE000001", t: "t" }] }).body,
    { ok: false, error: "not_configured" }
  );
  assert.deepEqual(
    h.post({ action: "link", token: "x", id: "FILE000001", t: "t" }).body,
    { ok: false, error: "not_configured" }
  );
});

test("H1 two thumbnails come back as data URIs fetched with the Bearer header", () => {
  const h = setup();
  const a = "FILE000001";
  const b = "FILE000002";
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220", hasThumbnail: true });
  h.fileOf(b, { thumbnailLink: "https://lh3.googleusercontent.com/b=s220", hasThumbnail: true });
  h.thumb("https://lh3.googleusercontent.com/a=s320", { bytes: jpeg });
  h.thumb("https://lh3.googleusercontent.com/b=s320", { bytes: jpeg });
  const r = h.postThumbs([{ id: a, t: ticketOf(a) }, { id: b, t: ticketOf(b) }]);
  const expected = "data:image/jpeg;base64," + Buffer.from(jpeg).toString("base64");
  assert.equal(r.body.ok, true);
  assert.equal(r.body.thumbs[a], expected);
  assert.equal(r.body.thumbs[b], expected);
  assert.equal(h.fetchCalls.length, 4);
  assert.equal(h.fetchCalls[0].url, DRIVE + "/files/" + a + "?fields=" + META_FIELDS);
  assert.equal(h.fetchCalls[2].url, "https://lh3.googleusercontent.com/a=s320");
  assert.equal(h.fetchCalls[2].opts.headers.Authorization, BEARER);
  assert.equal(h.fetchCalls[3].opts.headers.Authorization, BEARER);
});

test("H2 a file without thumbnailLink is null and gets no round-2 request", () => {
  const h = setup();
  const a = "FILE000001";
  h.fileOf(a, { hasThumbnail: false });
  const r = h.postThumbs([{ id: a, t: ticketOf(a) }]);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.thumbs[a], null);
  assert.equal(h.fetchCalls.length, 1);
});

test("H3 21 entries, an empty array and a string are bad_ids", () => {
  const h = setup();
  const many = [];
  for (let i = 0; i < 21; i += 1) {
    const id = "FILE" + String(i).padStart(6, "0");
    many.push({ id, t: ticketOf(id) });
  }
  assert.deepEqual(h.postThumbs(many).body, { ok: false, error: "bad_ids" });
  assert.deepEqual(h.postThumbs([]).body, { ok: false, error: "bad_ids" });
  const h2 = setup();
  assert.deepEqual(h2.post({ action: "thumbs", token: h2.token(), files: "x" }).body,
    { ok: false, error: "bad_ids" });
});

test("H4 one wrong ticket is not_found with no fetch", () => {
  const h = setup();
  const ids = ["FILE000001", "FILE000002", "FILE000003"];
  for (const id of ids) h.fileOf(id, { thumbnailLink: "https://lh3.googleusercontent.com/" + id });
  const entries = ids.map((id) => ({ id, t: ticketOf(id) }));
  entries[1].t = "0".repeat(32);
  assert.deepEqual(h.postThumbs(entries).body, { ok: false, error: "not_found" });
  assert.equal(h.fetchCalls.length, 0);
});

test("H5 a 403 thumbnail is null while the other is a data URI", () => {
  const h = setup();
  const a = "FILE000001";
  const b = "FILE000002";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220" });
  h.fileOf(b, { thumbnailLink: "https://lh3.googleusercontent.com/b=s220" });
  h.thumb("https://lh3.googleusercontent.com/a=s320", { status: 403, headers: {} });
  h.thumb("https://lh3.googleusercontent.com/b=s320", { bytes: [1, 2, 3] });
  const r = h.postThumbs([{ id: a, t: ticketOf(a) }, { id: b, t: ticketOf(b) }]);
  assert.equal(r.body.thumbs[a], null);
  assert.equal(r.body.thumbs[b], "data:image/jpeg;base64," + Buffer.from([1, 2, 3]).toString("base64"));
});

test("H6 foreign host, non-image type and 120001 bytes are null; 120000 bytes is a data URI", () => {
  const h = setup();
  const ids = ["FILE000011", "FILE000012", "FILE000013", "FILE000014"];
  h.fileOf(ids[0], { thumbnailLink: "https://evil.example/x.jpg" });
  h.fileOf(ids[1], { thumbnailLink: "https://lh3.googleusercontent.com/html=s220" });
  h.thumb("https://lh3.googleusercontent.com/html=s320", { headers: { "Content-Type": "text/html; charset=utf-8" } });
  h.fileOf(ids[2], { thumbnailLink: "https://lh3.googleusercontent.com/big=s220" });
  h.thumb("https://lh3.googleusercontent.com/big=s320", {
    bytes: Array.from({ length: 120001 }, (_, i) => i % 256)
  });
  const ok100 = Array.from({ length: 120000 }, (_, i) => i % 256);
  h.fileOf(ids[3], { thumbnailLink: "https://lh3.googleusercontent.com/ok=s220" });
  h.thumb("https://lh3.googleusercontent.com/ok=s320", { bytes: ok100 });
  const r = h.postThumbs(ids.map((id) => ({ id, t: ticketOf(id) })));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.thumbs[ids[0]], null);
  assert.ok(!h.fetchCalls.some((c) => c.url === "https://evil.example/x.jpg"));
  assert.equal(r.body.thumbs[ids[1]], null);
  assert.equal(r.body.thumbs[ids[2]], null);
  assert.equal(r.body.thumbs[ids[3]], "data:image/jpeg;base64," + Buffer.from(ok100).toString("base64"));
  assert.ok(h.fetchCalls.some((c) => c.url === "https://lh3.googleusercontent.com/big=s320"));
});

// --- thumb size: list 320 (default) / preview 1200 ---

const bytesOf = (n) => Array.from({ length: n }, (_, i) => i % 256);

test("TA no size and size 320 both fetch =s320; 120000 bytes pass the list cap", () => {
  const h = setup();
  const a = "FILE000021";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220" });
  h.thumb("https://lh3.googleusercontent.com/a=s320", { bytes: bytesOf(120000) });
  const plain = h.postThumbs([{ id: a, t: ticketOf(a) }]);
  assert.equal(plain.body.thumbs[a], "data:image/jpeg;base64," + Buffer.from(bytesOf(120000)).toString("base64"));
  const h2 = setup();
  h2.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220" });
  h2.thumb("https://lh3.googleusercontent.com/a=s320", { bytes: [1, 2, 3] });
  const sized = h2.post({ action: "thumbs", token: h2.token(), files: [{ id: a, t: ticketOf(a) }], size: 320 });
  assert.equal(sized.body.ok, true);
  assert.equal(sized.body.thumbs[a], "data:image/jpeg;base64," + Buffer.from([1, 2, 3]).toString("base64"));
  assert.equal(h2.fetchCalls[1].url, "https://lh3.googleusercontent.com/a=s320");
});

test("TB size 1200 fetches =s1200 for one file and accepts 1500000 bytes", () => {
  const h = setup();
  const a = "FILE000022";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220" });
  h.thumb("https://lh3.googleusercontent.com/a=s1200", { bytes: bytesOf(1500000) });
  const r = h.post({ action: "thumbs", token: h.token(), files: [{ id: a, t: ticketOf(a) }], size: 1200 });
  assert.equal(r.body.ok, true);
  assert.equal(r.body.thumbs[a], "data:image/jpeg;base64," + Buffer.from(bytesOf(1500000)).toString("base64"));
  assert.equal(h.fetchCalls[1].url, "https://lh3.googleusercontent.com/a=s1200");
});

test("TC a preview over 1500001 bytes is null while the list cap never applies to it", () => {
  const h = setup();
  const a = "FILE000023";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a" });
  h.thumb("https://lh3.googleusercontent.com/a=s1200", { bytes: bytesOf(1500001) });
  const r = h.post({ action: "thumbs", token: h.token(), files: [{ id: a, t: ticketOf(a) }], size: 1200 });
  assert.equal(r.body.ok, true);
  assert.equal(r.body.thumbs[a], null);
});

test("TD any other size is bad_request with no fetch", () => {
  for (const size of [640, 1600, "320", 0, -1, null]) {
    const h = setup();
    const a = "FILE000024";
    h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a" });
    const r = h.post({ action: "thumbs", token: h.token(), files: [{ id: a, t: ticketOf(a) }], size });
    assert.deepEqual(r.body, { ok: false, error: "bad_request" }, "size " + String(size));
    assert.equal(h.fetchCalls.length, 0, "size " + String(size));
  }
});

test("TE size 1200 with two files is bad_request", () => {
  const h = setup();
  const a = "FILE000025";
  const b = "FILE000026";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a" });
  h.fileOf(b, { thumbnailLink: "https://lh3.googleusercontent.com/b" });
  const r = h.post({
    action: "thumbs",
    token: h.token(),
    files: [{ id: a, t: ticketOf(a) }, { id: b, t: ticketOf(b) }],
    size: 1200
  });
  assert.deepEqual(r.body, { ok: false, error: "bad_request" });
  assert.equal(h.fetchCalls.length, 0);
});

test("TF the =s rewrite replaces one trailing size, appends when absent, and the host check still runs", () => {
  const h = setup();
  const withSize = "FILE000027";
  const without = "FILE000028";
  const foreign = "FILE000029";
  h.fileOf(withSize, { thumbnailLink: "https://lh3.googleusercontent.com/w=s220" });
  h.fileOf(without, { thumbnailLink: "https://lh3.googleusercontent.com/w2" });
  h.fileOf(foreign, { thumbnailLink: "https://evil.example/f=s220" });
  h.thumb("https://lh3.googleusercontent.com/w=s320", { bytes: [9] });
  h.thumb("https://lh3.googleusercontent.com/w2=s320", { bytes: [9] });
  const r = h.postThumbs([
    { id: withSize, t: ticketOf(withSize) },
    { id: without, t: ticketOf(without) },
    { id: foreign, t: ticketOf(foreign) }
  ]);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.thumbs[withSize], "data:image/jpeg;base64," + Buffer.from([9]).toString("base64"));
  assert.equal(r.body.thumbs[without], "data:image/jpeg;base64," + Buffer.from([9]).toString("base64"));
  assert.equal(r.body.thumbs[foreign], null);
  assert.ok(h.fetchCalls.some((c) => c.url === "https://lh3.googleusercontent.com/w=s320"));
  assert.ok(h.fetchCalls.some((c) => c.url === "https://lh3.googleusercontent.com/w2=s320"));
  assert.ok(!h.fetchCalls.some((c) => c.url === "https://evil.example/f=s320"));
});

// --- link (A2) ---

test("K1 a private file is shared, the ledger is written before the POST", () => {
  const h = setup();
  const id = "FILE000010";
  h.fileOf(id, { size: "5242880" });
  const r = h.postLink(id, ticketOf(id));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.url, "https://drive.google.com/uc?id=" + id);
  assert.equal(r.body.size, 5242880);
  assert.equal(h.permLog.length, 1);
  assert.equal(h.permLog[0].payload,
    '{"role":"reader","type":"anyone","allowFileDiscovery":false}');
  assert.equal(h.permLog[0].contentType, "application/json; charset=UTF-8");
  assert.equal(h.permLog[0].headers.Authorization, BEARER);
  assert.equal(h.props.get("sh_" + id), String(NOW + 1800000));
  assert.equal(h.permLog[0].propsAtPost.get("sh_" + id), String(NOW + 1800000));
  assert.equal(r.body.expiresAt, NOW + 1800000);
});

test("K2 shareTtlSec_ follows the D2 formula", () => {
  const h = setup();
  const cases = [
    [0, 1800], [300000000, 1800], [300000001, 1801], [500000000, 2600],
    [1073741824, 4895], [5249750000, 21599], [5250000000, 21600],
    [5368709120, 21600], [NaN, 1800]
  ];
  for (const [size, want] of cases) {
    assert.equal(h.ctx.shareTtlSec_(size), want, "size " + size);
  }
});

test("K3 an existing anyone permission with no ledger entry changes nothing", () => {
  const h = setup();
  const id = "FILE000011";
  h.fileOf(id, { permissions: [{ id: "P1", type: "anyone" }] });
  const r = h.postLink(id, ticketOf(id));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.expiresAt, null);
  assert.equal(h.permLog.length, 0);
  assert.equal(h.props.has("sh_" + id), false);
});

test("K4 an existing ledger entry keeps the later expiry and takes the earlier one", () => {
  const h = setup();
  const id = "FILE000012";
  h.fileOf(id, { size: "5242880", permissions: [{ id: "P1", type: "anyone" }] });
  h.props.set("sh_" + id, String(NOW + 5000000));
  const r = h.postLink(id, ticketOf(id));
  assert.equal(r.body.expiresAt, NOW + 5000000);
  assert.equal(h.props.get("sh_" + id), String(NOW + 5000000));

  const h2 = setup();
  h2.fileOf(id, { size: "5242880", permissions: [{ id: "P1", type: "anyone" }] });
  h2.props.set("sh_" + id, String(NOW + 100));
  const r2 = h2.postLink(id, ticketOf(id));
  assert.equal(r2.body.expiresAt, NOW + 1800000);
  assert.equal(h2.props.get("sh_" + id), String(NOW + 1800000));
  assert.equal(h.permLog.length + h2.permLog.length, 0);
});

test("K5 a wrong ticket is not_found; a bad id is bad_id; no fetch", () => {
  const h = setup();
  const id = "FILE000013";
  h.fileOf(id);
  assert.deepEqual(h.postLink(id, "0".repeat(32)).body, { ok: false, error: "not_found" });
  assert.equal(h.fetchCalls.length, 0);
  assert.deepEqual(h.postLink("../x", "t").body, { ok: false, error: "bad_id" });
  assert.equal(h.fetchCalls.length, 0);
});

test("K6 trashed, a folder and Drive 404 are not_found with no POST and no property", () => {
  const h = setup();
  const trashed = "FILE000014";
  const folder = "FILE000015";
  const gone = "FILE000016";
  h.fileOf(trashed, { trashed: true });
  h.fileOf(folder, { mimeType: FOLDER_MIME, webContentLink: undefined });
  h.fileStatus(gone, 404, {});
  for (const id of [trashed, folder, gone]) {
    assert.deepEqual(h.postLink(id, ticketOf(id)).body, { ok: false, error: "not_found" });
  }
  assert.equal(h.permLog.length, 0);
  assert.equal(h.props.size, 0);
});

test("K7 no webContentLink is no_download with no POST and no property", () => {
  const h = setup();
  const id = "FILE000017";
  h.fileOf(id, { webContentLink: undefined });
  assert.deepEqual(h.postLink(id, ticketOf(id)).body, { ok: false, error: "no_download" });
  assert.equal(h.permLog.length, 0);
  assert.equal(h.props.size, 0);
});

test("K8 a 403 permission POST is drive_403 and drops the fresh entry", () => {
  const h = setup();
  const id = "FILE000018";
  h.fileOf(id);
  h.state.permStatus = 403;
  assert.deepEqual(h.postLink(id, ticketOf(id)).body, { ok: false, error: "drive_403" });
  assert.equal(h.props.has("sh_" + id), false);
});

test("K9 a throwing permission POST is server and releases the lock once", () => {
  const h = setup();
  const id = "FILE000019";
  h.fileOf(id);
  h.state.permThrows = true;
  assert.deepEqual(h.postLink(id, ticketOf(id)).body, { ok: false, error: "server" });
  assert.equal(h.lock.released, 1);
});

// --- trash (A2) ---

test("T1 a file is trashed with a PATCH, its ledger entry goes and ok comes back", () => {
  const h = setup();
  const id = "FILE000030";
  h.fileOf(id);
  h.props.set("sh_" + id, String(NOW + 5000));
  const r = h.postTrash(id, ticketOf(id));
  assert.deepEqual(r.body, { ok: true, id });
  assert.equal(h.patchLog.length, 1);
  assert.equal(h.patchLog[0].id, id);
  assert.equal(h.patchLog[0].payload, '{"trashed":true}');
  assert.equal(h.patchLog[0].contentType, "application/json");
  assert.equal(h.patchLog[0].headers.Authorization, BEARER);
  assert.ok(h.fetchCalls.some((c) => c.url.indexOf("/files/" + id + "?fields=") !== -1));
  assert.equal(h.props.has("sh_" + id), false);
});

test("T2 a missing secret is not_configured, a bad token is auth, both with no fetch", () => {
  const h = setup("");
  assert.deepEqual(
    h.post({ action: "trash", token: "x", id: "FILE000031", t: "t" }).body,
    { ok: false, error: "not_configured" }
  );
  const h2 = setup();
  assert.deepEqual(
    h2.post({ action: "trash", token: "v1.9999999999999." + "a".repeat(64), id: "FILE000031", t: "t" }).body,
    { ok: false, error: "auth" }
  );
  assert.equal(h.fetchCalls.length + h2.fetchCalls.length, 0);
});

test("T3 a bad ticket is not_found and a bad id is bad_id, no fetch and no PATCH", () => {
  const h = setup();
  const id = "FILE000032";
  h.fileOf(id);
  const before = h.fetchCalls.length;
  assert.deepEqual(h.postTrash(id, "0".repeat(32)).body, { ok: false, error: "not_found" });
  assert.equal(h.fetchCalls.length, before);
  assert.deepEqual(h.post({ action: "trash", token: h.token(), id: "../x", t: "t" }).body,
    { ok: false, error: "bad_id" });
  assert.equal(h.patchLog.length, 0);
});

test("T4 an already trashed file and a Drive 404 are not_found with no PATCH", () => {
  const h = setup();
  const trashed = "FILE000034";
  const gone = "FILE000035";
  h.fileOf(trashed, { trashed: true });
  h.fileStatus(gone, 404, {});
  for (const id of [trashed, gone]) {
    assert.deepEqual(h.postTrash(id, ticketOf(id)).body, { ok: false, error: "not_found" });
  }
  assert.equal(h.patchLog.length, 0);
});

test("T4c the upload root itself is never trashed, even with a valid ticket", () => {
  const h = setup();
  const rootId = "ROOT000001";
  h.fileOf(rootId, { mimeType: FOLDER_MIME });
  h.cacheMap.set("root_id", rootId);
  assert.deepEqual(h.postTrash(rootId, ticketOf(rootId)).body, { ok: false, error: "not_found" });
  assert.equal(h.patchLog.length, 0);
});

// Owner 2026-12-15: folders get the ลบ button too (was: folders refused).
test("T4b a listed folder is trashed with one PATCH, like a file", () => {
  const h = setup();
  const folder = "FILE000033";
  h.fileOf(folder, { mimeType: FOLDER_MIME });
  assert.deepEqual(h.postTrash(folder, ticketOf(folder)).body, { ok: true, id: folder });
  assert.equal(h.patchLog.length, 1);
  assert.equal(h.patchLog[0].id, folder);
  assert.equal(h.patchLog[0].payload, '{"trashed":true}');
});

test("T5 a Drive 500 on the PATCH is drive_500 and keeps the ledger entry", () => {
  const h = setup();
  const id = "FILE000036";
  h.fileOf(id);
  h.props.set("sh_" + id, String(NOW + 5000));
  h.patchStatus(id, 500);
  assert.deepEqual(h.postTrash(id, ticketOf(id)).body, { ok: false, error: "drive_500" });
  assert.equal(h.props.get("sh_" + id), String(NOW + 5000));
});

test("T6 a 404 on the PATCH is not_found", () => {
  const h = setup();
  const id = "FILE000037";
  h.fileOf(id);
  h.patchStatus(id, 404);
  assert.deepEqual(h.postTrash(id, ticketOf(id)).body, { ok: false, error: "not_found" });
});

test("T7 a non-200 file GET is drive_<status> with no PATCH", () => {
  const h = setup();
  const id = "FILE000038";
  h.fileStatus(id, 403, {});
  assert.deepEqual(h.postTrash(id, ticketOf(id)).body, { ok: false, error: "drive_403" });
  assert.equal(h.patchLog.length, 0);
});

test("T8 a throwing PATCH is server and still answers its answer", () => {
  const h = setup();
  const id = "FILE000039";
  h.fileOf(id);
  h.state.patchThrows = true;
  assert.deepEqual(h.postTrash(id, ticketOf(id)).body, { ok: false, error: "server" });
});

test("T9 a failing property delete still answers ok", () => {
  const h = setup();
  const id = "FILE000040";
  h.fileOf(id);
  h.props.set("sh_" + id, String(NOW + 5000));
  h.state.propDelThrows = true;
  assert.deepEqual(h.postTrash(id, ticketOf(id)).body, { ok: true, id });
  assert.equal(h.consoleErrors.length, 1);
});

// --- share sweep (A2) ---

test("W1 a due entry loses its anyone permission and its entry", () => {
  const h = setup();
  const id = "FILE000020";
  h.fileOf(id, { permissions: [{ id: "P1", type: "anyone" }, { id: "P2", type: "user" }] });
  h.props.set("sh_" + id, String(NOW - 1));
  assert.equal(h.ctx.sweepShares(), 1);
  assert.equal(h.permLog.length, 1);
  assert.equal(h.permLog[0].kind, "delete");
  assert.equal(h.permLog[0].permId, "P1");
  assert.equal(h.props.has("sh_" + id), false);
});

test("W2 an entry N + 1 is kept, one exactly at N is swept", () => {
  const h = setup();
  const kept = "FILE000021";
  const due = "FILE000022";
  h.fileOf(kept, { permissions: [{ id: "P1", type: "anyone" }] });
  h.fileOf(due, { permissions: [{ id: "P2", type: "anyone" }] });
  h.props.set("sh_" + kept, String(NOW + 1));
  h.props.set("sh_" + due, String(NOW));
  assert.equal(h.ctx.sweepShares(), 1);
  assert.equal(h.props.has("sh_" + kept), true);
  assert.equal(h.props.has("sh_" + due), false);
});

test("W3 a due entry whose file is 404 drops the entry without a DELETE", () => {
  const h = setup();
  const id = "FILE000023";
  h.fileStatus(id, 404, {});
  h.props.set("sh_" + id, String(NOW - 1));
  assert.equal(h.ctx.sweepShares(), 1);
  assert.equal(h.props.has("sh_" + id), false);
  assert.equal(h.permLog.length, 0);
});

test("W4 a 500 DELETE keeps the entry and removes nothing", () => {
  const h = setup();
  const id = "FILE000024";
  h.fileOf(id, { permissions: [{ id: "P1", type: "anyone" }] });
  h.props.set("sh_" + id, String(NOW - 1));
  h.state.delStatus = 500;
  assert.equal(h.ctx.sweepShares(), 0);
  assert.equal(h.props.has("sh_" + id), true);
});

test("W5 a start sweeps once, gates for 300 s and spares a later due entry", () => {
  const h = setup();
  const id = "FILE000025";
  const later = "FILE000026";
  h.fileOf(id, { permissions: [{ id: "P1", type: "anyone" }] });
  h.fileOf(later, { permissions: [{ id: "P2", type: "anyone" }] });
  h.props.set("sh_" + id, String(NOW - 1));
  assert.equal(h.post(okBody()).body.ok, true);
  assert.equal(h.props.has("sh_" + id), false);
  assert.deepEqual(h.cachePuts, [{ key: "cloudup.sweep", value: "1", ttl: 300 }]);
  h.props.set("sh_" + later, String(NOW - 1));
  assert.equal(h.post(okBody()).body.ok, true);
  assert.equal(h.props.has("sh_" + later), true);
});

test("W6 a throwing getProperties still lets start answer ok", () => {
  const h = setup();
  h.state.propGetsThrow = true;
  assert.equal(h.post(okBody()).body.ok, true);
  assert.equal(h.consoleErrors.length >= 1, true);
});

test("W7 five due entries and one POST sweep exactly the three lowest keys", () => {
  const h = setup();
  const ids = ["AAAA000001", "AAAA000002", "AAAA000003", "AAAA000004", "AAAA000005"];
  for (const id of ids) {
    h.fileOf(id, { permissions: [{ id: "P" + id, type: "anyone" }] });
    h.props.set("sh_" + id, String(NOW - 1));
  }
  assert.equal(h.post(okBody()).body.ok, true);
  for (const id of ids.slice(0, 3)) assert.equal(h.props.has("sh_" + id), false, id);
  for (const id of ids.slice(3)) assert.equal(h.props.has("sh_" + id), true, id);
  assert.equal(h.condCount = h.permLog.filter((p) => p.kind === "delete").length, 3);
});

test("W8 an empty ledger sweeps nothing and keeps the start lock count", () => {
  const h = setup();
  h.post(okBody());
  assert.equal(h.lock.waits.length, 3);
  assert.deepEqual(h.lock.waits, [20000, 20000, 20000]);
});

test("Z1 a Drive throw whose text holds the token answers exactly server", () => {
  const h = setup();
  h.state.respond = () => {
    throw new Error("bad " + TOKEN);
  };
  const r = h.postLink("FILE000027", ticketOf("FILE000027"));
  assert.equal(r.text, '{"ok":false,"error":"server"}');
});

// --- login root listing (S1) ----------------------------------------------

test("R1 login carries the exact root listing and keeps the token fields", () => {
  const h = setup();
  const root = h.seedRoot();
  h.driveAnswer(root.id, 200, {
    files: [
      { id: "EEEEEEEEEE", name: "d", mimeType: "application/vnd.google-apps.folder" },
      { id: "FFFFFFFFF0", name: "f.jpg", mimeType: "image/jpeg", size: "9", hasThumbnail: true }
    ],
    nextPageToken: "PN"
  });
  const b = h.login(PASSWORD).body;
  assert.equal(b.ok, true);
  assert.match(b.token, /^v1\.\d{13}\.[0-9a-f]{64}$/);
  assert.equal(b.expiresAt, NOW + 2592000000);
  assert.equal(b.root.ok, true);
  assert.equal(b.root.folderId, root.id);
  assert.equal(b.root.nextPageToken, "PN");
  assert.deepEqual(b.root.items.map((i) => i.id), ["EEEEEEEEEE", "FFFFFFFFF0"]);
  assert.deepEqual(b.root.items.map((i) => i.kind), ["folder", "file"]);
  assert.deepEqual(b.root.items.map((i) => i.size), [null, 9]);
  assert.equal(b.root.items[0].t, ticketOf("EEEEEEEEEE"));
  assert.equal(b.root.items[1].hasThumb, true);
  // The same answer a plain root list gives, from the same Drive fetch.
  const listed = h.list().body;
  assert.deepEqual(listed, b.root);
});

test("R2 login on a missing root answers the empty root and creates nothing", () => {
  const h = setup();
  const b = h.login(PASSWORD).body;
  assert.equal(b.ok, true);
  assert.deepEqual(b.root, { ok: true, folderId: null, items: [], nextPageToken: null });
  assert.equal(h.created.length, 0);
  assert.equal(h.fetchCalls.length, 0);
});

test("R3 a failing root listing still returns the token with an error root", () => {
  const h = setup();
  const root = h.seedRoot();
  h.driveAnswer(root.id, 500, {});
  const b = h.login(PASSWORD).body;
  assert.equal(b.ok, true);
  assert.match(b.token, /^v1\./);
  assert.deepEqual(b.root, { ok: false, error: "drive_500" });
});

// --- root id cache (S2) ---------------------------------------------------

test("R4 the second root list uses the cached id and skips the lookup", () => {
  const h = setup();
  const root = h.seedRoot();
  h.driveAnswer(root.id, 200, { files: [{ id: "GGGGGGGGGG", name: "g", mimeType: "application/vnd.google-apps.folder" }] });
  assert.equal(h.list().body.ok, true);
  assert.deepEqual(h.cachePuts.filter((p) => p.key === "root_id"),
    [{ key: "root_id", value: root.id, ttl: 21600 }]);
  // A root folder that no longer answers the by-name lookup.
  h.ctx.DriveApp.getRootFolder = () => ({
    getFoldersByName: () => ({ hasNext: () => false, next: () => null })
  });
  const b = h.list().body;
  assert.equal(b.ok, true);
  assert.deepEqual(b.items.map((i) => i.id), ["GGGGGGGGGG"]);
  const n = h.fetchCalls.length;
  assert.ok(decodeURIComponent(h.fetchCalls[n - 1].url).includes("'" + root.id + "' in parents"));
});

test("R5 a cached id that 404s falls back to the lookup and refreshes the key", () => {
  const h = setup();
  const fresh = h.seedRoot();
  h.cacheMap.set("root_id", "DELETED000");
  h.driveAnswer("DELETED000", 404, {});
  h.driveAnswer(fresh.id, 200, { files: [{ id: "HHHHHHHHHH", name: "h.jpg", mimeType: "image/jpeg" }] });
  const b = h.list().body;
  assert.equal(b.ok, true);
  assert.equal(b.folderId, fresh.id);
  assert.deepEqual(b.items.map((i) => i.id), ["HHHHHHHHHH"]);
  assert.equal(h.cacheMap.get("root_id"), fresh.id);
  assert.ok(h.fetchCalls.some((c) => decodeURIComponent(c.url).includes("DELETED000")));
  assert.ok(decodeURIComponent(h.fetchCalls[h.fetchCalls.length - 1].url).includes("'" + fresh.id + "' in parents"));
});

test("R6 a stale cached id and a missing root answer empty, drop the key, create nothing", () => {
  const h = setup();
  h.cacheMap.set("root_id", "DELETED000");
  h.driveAnswer("DELETED000", 404, {});
  const b = h.list().body;
  assert.deepEqual(b, { ok: true, folderId: null, items: [], nextPageToken: null });
  assert.equal(h.cacheMap.has("root_id"), false);
  assert.equal(h.created.length, 0);
});

test("R7 the cached id is not consulted for a folderId list", () => {
  const h = setup();
  const folder = h.seed("root", "day");
  h.cacheMap.set("root_id", "DELETED000");
  h.driveAnswer(folder.id, 200, { files: [] });
  const b = h.post({ action: "list", token: h.token(), folderId: folder.id, t: ticketOf(folder.id) }).body;
  assert.equal(b.ok, true);
  assert.equal(b.folderId, folder.id);
});

// --- thumbnail cache (S3) -------------------------------------------------

test("U1 a cached 320 thumbnail is served with no fetch; the other one is fetched", () => {
  const h = setup();
  const a = "FILE000010";
  const b = "FILE000011";
  h.fileOf(b, { thumbnailLink: "https://lh3.googleusercontent.com/b=s220" });
  h.thumb("https://lh3.googleusercontent.com/b=s320", { bytes: [1, 2, 3] });
  h.cacheMap.set("th320_" + a, "data:image/jpeg;base64,CACHED");
  const r = h.postThumbs([{ id: a, t: ticketOf(a) }, { id: b, t: ticketOf(b) }]).body;
  assert.equal(r.ok, true);
  assert.equal(r.thumbs[a], "data:image/jpeg;base64,CACHED");
  assert.equal(r.thumbs[b], "data:image/jpeg;base64," + Buffer.from([1, 2, 3]).toString("base64"));
  assert.equal(h.fetchCalls.length, 2);
  assert.equal(h.fetchCalls[h.fetchCalls.length - 1].url, "https://lh3.googleusercontent.com/b=s320");
  assert.deepEqual(h.cachePuts.filter((p) => p.key.indexOf("th320_") === 0).map((p) => p.key),
    ["th320_" + b]);
});

test("U2 two hits cost no Drive call at all and keep the every-id answer", () => {
  const h = setup();
  const a = "FILE000012";
  const b = "FILE000013";
  h.cacheMap.set("th320_" + a, "data:image/jpeg;base64,AA");
  h.cacheMap.set("th320_" + b, "data:image/jpeg;base64,BB");
  const r = h.postThumbs([{ id: a, t: ticketOf(a) }, { id: b, t: ticketOf(b) }]).body;
  assert.deepEqual(r, { ok: true, thumbs: { [a]: "data:image/jpeg;base64,AA", [b]: "data:image/jpeg;base64,BB" } });
  assert.equal(h.fetchCalls.length, 0);
});

test("U3 a bad ticket is not_found although a value is cached", () => {
  const h = setup();
  const a = "FILE000014";
  h.cacheMap.set("th320_" + a, "data:image/jpeg;base64,AA");
  assert.deepEqual(h.postThumbs([{ id: a, t: "0".repeat(32) }]).body, { ok: false, error: "not_found" });
  assert.equal(h.fetchCalls.length, 0);
});

test("U4 a missing or bad token is auth although values are cached", () => {
  const h = setup();
  const a = "FILE000015";
  h.cacheMap.set("th320_" + a, "data:image/jpeg;base64,AA");
  assert.deepEqual(h.post({ action: "thumbs", files: [{ id: a, t: ticketOf(a) }] }).body,
    { ok: false, error: "auth" });
  assert.equal(h.fetchCalls.length, 0);
});

test("U5 a fetched value over 95000 chars is answered but not stored, one at the cap is stored", () => {
  const h = setup();
  const big = "FILE000016";
  const fit = "FILE000017";
  const primed = "FILE000020";
  h.fileOf(big, { thumbnailLink: "https://lh3.googleusercontent.com/big=s220" });
  h.fileOf(fit, { thumbnailLink: "https://lh3.googleusercontent.com/fit=s220" });
  // 72000 bytes -> 96000 base64 chars + the 23-char prefix: over the cap.
  h.thumb("https://lh3.googleusercontent.com/big=s320", { bytes: new Array(72000).fill(1) });
  // 70000 bytes -> 93336 base64 chars + prefix: under the cap.
  h.thumb("https://lh3.googleusercontent.com/fit=s320", { bytes: new Array(70000).fill(2) });
  h.cacheMap.set("th320_" + primed, "data:image/jpeg;base64," + "C".repeat(95000 - 23));
  const r = h.postThumbs([
    { id: big, t: ticketOf(big) },
    { id: fit, t: ticketOf(fit) },
    { id: primed, t: ticketOf(primed) }
  ]).body;
  assert.equal(r.ok, true);
  assert.equal(r.thumbs[big].length, 96000 + 23);
  assert.equal(r.thumbs[fit].length, 93336 + 23);
  assert.equal(r.thumbs[primed].length, 95000);
  assert.deepEqual(h.cachePuts.filter((p) => p.key.indexOf("th320_") === 0).map((p) => p.key),
    ["th320_" + fit]);
  assert.ok(h.cachePuts.every((p) => p.value.length <= 95000));
});

test("U6 a preview is never cached, a list request is", () => {
  const h = setup();
  const a = "FILE000018";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220" });
  h.thumb("https://lh3.googleusercontent.com/a=s1200", { bytes: [9] });
  h.thumb("https://lh3.googleusercontent.com/a=s320", { bytes: [8] });
  const p = h.post({ action: "thumbs", token: h.token(), files: [{ id: a, t: ticketOf(a) }], size: 1200 }).body;
  assert.equal(p.ok, true);
  assert.equal(h.cachePuts.filter((x) => x.key.indexOf("th320_") === 0).length, 0);
  h.postThumbs([{ id: a, t: ticketOf(a) }]);
  assert.equal(h.cachePuts.filter((x) => x.key === "th320_" + a).length, 1);
});

test("U7 an oversize thumbnail is null and stores nothing", () => {
  const h = setup();
  const a = "FILE000019";
  h.fileOf(a, { thumbnailLink: "https://lh3.googleusercontent.com/a=s220" });
  h.thumb("https://lh3.googleusercontent.com/a=s320", { bytes: new Array(120001).fill(1) });
  const r = h.postThumbs([{ id: a, t: ticketOf(a) }]).body;
  assert.equal(r.thumbs[a], null);
  assert.equal(h.cachePuts.filter((x) => x.key === "th320_" + a).length, 0);
});

// --- list created (R1) ----------------------------------------------------

test("L10 list items carry created from Drive createdTime, or null", () => {
  const h = setup();
  const root = h.seedRoot();
  h.driveAnswer(root.id, 200, {
    files: [
      { id: "CREATED0001", name: "a.jpg", mimeType: "image/jpeg", size: "5", createdTime: "2026-12-14T08:15:00.000Z" },
      { id: "CREATED0002", name: "b.jpg", mimeType: "image/jpeg" },
      { id: "CREATED0003", name: "c", mimeType: FOLDER_MIME, createdTime: "2026-12-13T00:00:00.000Z" }
    ]
  });
  const b = h.list().body;
  assert.equal(b.items[0].created, "2026-12-14T08:15:00.000Z");
  assert.equal(b.items[1].created, null);
  assert.equal(b.items[2].created, "2026-12-13T00:00:00.000Z");
  assert.equal(b.items[1].kind, "file");
});

// --- search ---------------------------------------------------------------

const isFolderQuery = (dec) => dec.includes("mimeType = '" + FOLDER_MIME + "' and trashed = false");

test("S1 search walks two day folders and a sender subfolder, files only, newest first, paths set", () => {
  const h = setup();
  const t = h.token();
  const trashedRoot = h.seed("root", ROOT_NAME);
  trashedRoot.trashed = true;
  const root = h.seedRoot();
  const day1 = h.seed(root.id, "2026-12-14");
  const sender = h.seed(day1.id, "annis");
  const day2 = h.seed(root.id, "2026-12-15");
  const folderLog = [];
  const fileLog = [];
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    if (isFolderQuery(dec)) {
      folderLog.push(dec);
      if (dec.includes("('" + root.id + "' in parents)")) {
        return h.resOf(200, { files: [
          { id: day1.id, name: "2026-12-14", parents: [root.id] },
          { id: day2.id, name: "2026-12-15", parents: [root.id] }
        ] });
      }
      if (dec.includes("'" + day1.id + "' in parents")) {
        return h.resOf(200, { files: [{ id: sender.id, name: "annis", parents: [day1.id] }] });
      }
      return h.resOf(200, { files: [] });
    }
    fileLog.push(dec);
    return h.resOf(200, { files: [
      { id: "SRCHFILE001", name: "a.jpg", mimeType: "image/jpeg", size: "10", hasThumbnail: true, createdTime: "2026-12-14T08:15:00.000Z", parents: [day1.id] },
      { id: "SRCHFILE002", name: "b.mp4", mimeType: "video/mp4", size: "20", hasThumbnail: false, createdTime: "2026-12-16T01:00:00.000Z", parents: [sender.id] },
      { id: "SRCHFILE003", name: "c.pdf", mimeType: "application/pdf", createdTime: "2026-12-15T10:00:00.000Z", parents: [day2.id] },
      { id: "SRCHFILE004", name: "folder.jpg", mimeType: FOLDER_MIME, createdTime: "2026-12-17T00:00:00.000Z", parents: [day1.id] }
    ] });
  };
  const r = h.post({ action: "search", token: t, q: "jpg" });
  assert.equal(r.body.ok, true);
  assert.equal(r.body.more, false);
  assert.deepEqual(r.body.items, [
    { id: "SRCHFILE002", t: ticketOf("SRCHFILE002"), name: "b.mp4", kind: "file", mimeType: "video/mp4", size: 20, hasThumb: false, created: "2026-12-16T01:00:00.000Z", path: "2026-12-14 / annis" },
    { id: "SRCHFILE003", t: ticketOf("SRCHFILE003"), name: "c.pdf", kind: "file", mimeType: "application/pdf", size: null, hasThumb: false, created: "2026-12-15T10:00:00.000Z", path: "2026-12-15" },
    { id: "SRCHFILE001", t: ticketOf("SRCHFILE001"), name: "a.jpg", kind: "file", mimeType: "image/jpeg", size: 10, hasThumb: true, created: "2026-12-14T08:15:00.000Z", path: "2026-12-14" }
  ]);
  assert.equal(folderLog.length, 3);
  assert.ok(folderLog[0].includes("q=mimeType = '" + FOLDER_MIME + "' and trashed = false and ('" + root.id + "' in parents)"));
  assert.ok(folderLog[1].includes("('" + day1.id + "' in parents or '" + day2.id + "' in parents)"));
  assert.ok(folderLog[2].includes("('" + sender.id + "' in parents)"));
  assert.equal(fileLog.length, 1);
  assert.ok(fileLog[0].includes("('" + root.id + "' in parents or '" + day1.id + "' in parents or '" + day2.id + "' in parents or '" + sender.id + "' in parents) and name contains 'jpg' and trashed = false and mimeType != '" + FOLDER_MIME + "'"));
  assert.ok(fileLog[0].includes("pageSize=100"));
  assert.ok(fileLog[0].includes("fields=nextPageToken,files(id,name,mimeType,size,hasThumbnail,createdTime,parents)"));
  assert.deepEqual(h.cachePuts.filter((p) => p.key === "cloudup.tree").map((p) => p.ttl), [300]);
  assert.equal(JSON.parse(h.cacheMap.get("cloudup.tree"))[0].id, root.id);
});

test("S2 search escapes backslash then quote in q and trims it", () => {
  const h = setup();
  const t = h.token();
  h.seedRoot();
  const fileLog = [];
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    if (isFolderQuery(dec)) return h.resOf(200, { files: [] });
    fileLog.push({ url, dec });
    return h.resOf(200, { files: [] });
  };
  const r = h.post({ action: "search", token: t, q: "  a'b\\c  " });
  assert.deepEqual(r.body, { ok: true, items: [], more: false });
  assert.equal(fileLog.length, 1);
  assert.ok(fileLog[0].dec.includes("name contains 'a\\'b\\\\c' and trashed = false"));
  assert.ok(fileLog[0].url.includes(encodeURIComponent("name contains 'a\\'b\\\\c'")));
});

test("S3 search bad_query (empty, 61 chars, non-string) and auth/not_configured, none fetch", () => {
  const h0 = setup("");
  assert.deepEqual(h0.post({ action: "search", token: "x", q: "a" }).body, { ok: false, error: "not_configured" });
  const h = setup();
  const t = h.token();
  for (const q of ["", "   ", "a".repeat(61), 5, null, undefined, {}, ["a"]]) {
    assert.deepEqual(h.post({ action: "search", token: t, q }).body, { ok: false, error: "bad_query" }, "q " + JSON.stringify(q));
  }
  assert.deepEqual(h.post({ action: "search", q: "" }).body, { ok: false, error: "auth" });
  assert.deepEqual(h.post({ action: "search", token: "v1.9999999999999." + "a".repeat(64), q: "a" }).body, { ok: false, error: "auth" });
  assert.equal(h.fetchCalls.length, 0);
  // 60 chars and trimmed 1 char are accepted; no root folder answers empty without a fetch.
  assert.deepEqual(h.post({ action: "search", token: t, q: "a".repeat(60) }).body, { ok: true, items: [], more: false });
  assert.deepEqual(h.post({ action: "search", token: t, q: "  a  " }).body, { ok: true, items: [], more: false });
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(h.created.length, 0);
});

test("S4 search caps at 100 newest first and sets more when capped or a query has nextPageToken", () => {
  const h = setup();
  const t = h.token();
  const root = h.seedRoot();
  const dayA = h.seed(root.id, "2026-12-14");
  let mode = "many";
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    if (isFolderQuery(dec)) {
      if (dec.includes("('" + root.id + "' in parents)")) {
        return h.resOf(200, { files: [{ id: dayA.id, name: "2026-12-14", parents: [root.id] }] });
      }
      return h.resOf(200, { files: [] });
    }
    if (mode === "many") {
      const files = [];
      for (let i = 0; i < 105; i += 1) {
        const id = "MANY" + String(i).padStart(6, "0");
        files.push({
          id, name: "f" + i + ".jpg", mimeType: "image/jpeg", size: "1",
          createdTime: "2026-12-14T00:" + String(Math.floor(i / 60)).padStart(2, "0") + ":" + String(i % 60).padStart(2, "0") + ".000Z",
          parents: [dayA.id]
        });
      }
      return h.resOf(200, { files });
    }
    if (mode === "next") {
      return h.resOf(200, {
        files: [{ id: "NEXTFILE001", name: "n.jpg", mimeType: "image/jpeg", createdTime: "2026-12-14T00:00:01.000Z", parents: [dayA.id] }],
        nextPageToken: "P2"
      });
    }
    return h.resOf(200, { files: [{ id: "LASTFILE001", name: "l.jpg", mimeType: "image/jpeg", createdTime: "2026-12-14T00:00:01.000Z", parents: [dayA.id] }] });
  };
  const r1 = h.post({ action: "search", token: t, q: "f" }).body;
  assert.equal(r1.ok, true);
  assert.equal(r1.items.length, 100);
  assert.equal(r1.more, true);
  assert.equal(r1.items[0].id, "MANY000104");
  assert.equal(r1.items[99].id, "MANY000005");
  mode = "next";
  const r2 = h.post({ action: "search", token: t, q: "n" }).body;
  assert.equal(r2.items.length, 1);
  assert.equal(r2.more, true);
  mode = "last";
  const r3 = h.post({ action: "search", token: t, q: "l" }).body;
  assert.equal(r3.items.length, 1);
  assert.equal(r3.more, false);
});

test("S5 a cached tree skips the folder walk; only file name queries are fetched", () => {
  const h = setup();
  const t = h.token();
  const root = h.seedRoot();
  h.cacheMap.set("root_id", root.id);
  h.cacheMap.set("cloudup.tree", JSON.stringify([
    { id: root.id, path: "" },
    { id: "DAY0000001", path: "2026-12-14" },
    { id: "SND0000001", path: "2026-12-14 / annis" }
  ]));
  const queries = [];
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    queries.push(dec);
    return h.resOf(200, { files: [
      { id: "CACHEFILE1", name: "a.jpg", mimeType: "image/jpeg", createdTime: "2026-12-14T08:15:00.000Z", parents: ["SND0000001"] }
    ] });
  };
  const r = h.post({ action: "search", token: t, q: "a" }).body;
  assert.equal(r.ok, true);
  assert.equal(r.items[0].path, "2026-12-14 / annis");
  assert.equal(queries.length, 1);
  assert.ok(!isFolderQuery(queries[0]));
  assert.ok(queries[0].includes("('" + root.id + "' in parents or 'DAY0000001' in parents or 'SND0000001' in parents)"));
  assert.equal(h.cachePuts.filter((p) => p.key === "cloudup.tree").length, 0);
});

test("S6 search queries parents in groups of at most 30", () => {
  const h = setup();
  const t = h.token();
  const root = h.seedRoot();
  const kids = [];
  for (let i = 0; i < 35; i += 1) {
    kids.push({ id: "GROUPFOLD" + String(i).padStart(2, "0"), name: "g" + i, parents: [root.id] });
  }
  const folderQueries = [];
  const fileQueries = [];
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    if (isFolderQuery(dec)) {
      folderQueries.push(dec);
      if (dec.includes("q=mimeType = '" + FOLDER_MIME + "' and trashed = false and ('" + root.id + "' in parents)")) {
        return h.resOf(200, { files: kids });
      }
      return h.resOf(200, { files: [] });
    }
    fileQueries.push(dec);
    return h.resOf(200, { files: [] });
  };
  const r = h.post({ action: "search", token: t, q: "a" }).body;
  assert.equal(r.ok, true);
  const parentsIn = (q) => (q.match(/ in parents/g) || []).length;
  for (const q of folderQueries) assert.ok(parentsIn(q) <= 30, "folder group " + parentsIn(q));
  assert.equal(folderQueries.length, 3);
  assert.deepEqual(folderQueries.slice(1).map(parentsIn), [30, 5]);
  assert.equal(fileQueries.length, 2);
  assert.deepEqual(fileQueries.map(parentsIn), [30, 6]);
});

test("S7 search folder walk stops at depth 3 and never expands a depth-3 folder", () => {
  const h = setup();
  const t = h.token();
  const root = h.seedRoot();
  const d1 = h.seed(root.id, "d1");
  const d2 = h.seed(d1.id, "d2");
  const d3 = h.seed(d2.id, "d3");
  const folderLog = [];
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    if (isFolderQuery(dec)) {
      folderLog.push(dec);
      if (dec.includes("('" + root.id + "' in parents)")) {
        return h.resOf(200, { files: [{ id: d1.id, name: "d1", parents: [root.id] }] });
      }
      if (dec.includes("'" + d1.id + "' in parents")) {
        return h.resOf(200, { files: [{ id: d2.id, name: "d2", parents: [d1.id] }] });
      }
      if (dec.includes("'" + d2.id + "' in parents")) {
        return h.resOf(200, { files: [{ id: d3.id, name: "d3", parents: [d2.id] }] });
      }
      return h.resOf(200, { files: [{ id: "D4FOLDER001", name: "d4", parents: [d3.id] }] });
    }
    return h.resOf(200, { files: [{ id: "DEEPFILE001", name: "deep.jpg", mimeType: "image/jpeg", createdTime: "2026-12-14T08:15:00.000Z", parents: [d3.id] }] });
  };
  const r = h.post({ action: "search", token: t, q: "deep" }).body;
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].path, "d1 / d2 / d3");
  assert.equal(folderLog.length, 3);
  assert.ok(!folderLog.some((q) => q.includes("'" + d3.id + "' in parents")));
  assert.ok(!r.items.some((i) => i.id === "D4FOLDER001"));
});

test("S8 a tree whose JSON exceeds 90000 chars is not cached", () => {
  const h = setup();
  const t = h.token();
  const root = h.seedRoot();
  const many = [];
  for (let i = 0; i < 350; i += 1) {
    many.push({ id: "BIGFOLDER" + String(i).padStart(4, "0"), name: "n".repeat(240) + i, parents: [root.id] });
  }
  h.state.driveQuery = (url) => {
    const dec = decodeURIComponent(url);
    if (isFolderQuery(dec)) {
      if (dec.includes("('" + root.id + "' in parents)")) {
        const m = /pageToken=P(\d+)/.exec(dec);
        const start = m ? Number(m[1]) : 0;
        const body = { files: many.slice(start, start + 100) };
        if (start + 100 < many.length) body.nextPageToken = "P" + (start + 100);
        return h.resOf(200, body);
      }
      return h.resOf(200, { files: [] });
    }
    return h.resOf(200, { files: [] });
  };
  const r = h.post({ action: "search", token: t, q: "a" }).body;
  assert.equal(r.ok, true);
  assert.equal(h.cachePuts.filter((p) => p.key === "cloudup.tree").length, 0);
});

test("S9 search Drive errors: folder walk 500 and name query 403 are drive_<status>; a throw is server", () => {
  const h = setup();
  const t = h.token();
  const root = h.seedRoot();
  h.state.driveQuery = (url) => {
    if (isFolderQuery(decodeURIComponent(url))) return h.resOf(500, {});
    return h.resOf(200, { files: [] });
  };
  assert.deepEqual(h.post({ action: "search", token: t, q: "a" }).body, { ok: false, error: "drive_500" });
  assert.equal(h.cachePuts.filter((p) => p.key === "cloudup.tree").length, 0);
  h.cacheMap.set("root_id", root.id);
  h.cacheMap.set("cloudup.tree", JSON.stringify([{ id: root.id, path: "" }]));
  h.state.driveQuery = () => h.resOf(403, {});
  assert.deepEqual(h.post({ action: "search", token: t, q: "a" }).body, { ok: false, error: "drive_403" });
  h.state.driveQuery = () => {
    throw new Error("boom");
  };
  assert.deepEqual(h.post({ action: "search", token: t, q: "a" }).body, { ok: false, error: "server" });
});

// --- rename ---------------------------------------------------------------

test("N1 rename sends one PATCH with the new name and appProperties.origName = the old name", () => {
  const h = setup();
  const t = h.token();
  const id = "RENAMEFILE1";
  h.fileOf(id, { name: "old name.jpg" });
  const r = h.post({ action: "rename", token: t, items: [{ id, t: ticketOf(id), name: "2026-12-14_รูป_001" }] });
  assert.deepEqual(r.body, { ok: true, results: [{ id, ok: true, name: "2026-12-14_รูป_001.jpg", oldName: "old name.jpg" }] });
  assert.equal(h.patchLog.length, 1);
  assert.equal(h.patchLog[0].id, id);
  assert.equal(h.patchLog[0].payload, JSON.stringify({ name: "2026-12-14_รูป_001.jpg", appProperties: { origName: "old name.jpg" } }));
  assert.equal(h.patchLog[0].contentType, "application/json");
  assert.equal(h.patchLog[0].headers.Authorization, BEARER);
  const getUrl = DRIVE + "/files/" + id + "?fields=" + encodeURIComponent("id,name,mimeType,trashed,appProperties");
  const patchUrl = DRIVE + "/files/" + id + "?fields=" + encodeURIComponent("id,name");
  assert.ok(h.fetchCalls.some((c) => c.url === getUrl && c.opts.method === "get"));
  const patchCall = h.fetchCalls.find((c) => c.opts.method === "patch");
  assert.equal(patchCall.url, patchUrl);
  assert.equal(patchCall.opts.muteHttpExceptions, true);
});

test("N2 an existing appProperties.origName is kept; oldName is still the current name", () => {
  const h = setup();
  const t = h.token();
  const id = "RENAMEFILE2";
  h.fileOf(id, { name: "current.jpg", appProperties: { origName: "first ever.jpg" } });
  const r = h.post({ action: "rename", token: t, items: [{ id, t: ticketOf(id), name: "new name" }] });
  assert.equal(r.body.results[0].ok, true);
  assert.equal(r.body.results[0].name, "new name.jpg");
  assert.equal(r.body.results[0].oldName, "current.jpg");
  assert.equal(JSON.parse(h.patchLog[0].payload).appProperties.origName, "first ever.jpg");
});

test("N3 rename keeps the old extension per the contract rules", () => {
  const cases = [
    ["IMG_1.JPG", "2026-12-14_รูป_001", "2026-12-14_รูป_001.JPG"],
    ["IMG_1.JPG", "x.jpg", "x.jpg"],
    ["noext", "renamed", "renamed"],
    ["archive.tar.gz", "renamed", "renamed.gz"],
    ["trailing.", "renamed", "renamed"],
    ["a.123456789", "renamed", "renamed"],
    ["notes.txt", "n.txt", "n.txt"],
    ["photo.jpeg", "pic.PNG", "pic.PNG.jpeg"]
  ];
  cases.forEach(([oldName, wanted, expect], i) => {
    const h = setup();
    const t = h.token();
    const id = "EXTFILE" + String(i).padStart(4, "0");
    h.fileOf(id, { name: oldName });
    const r = h.post({ action: "rename", token: t, items: [{ id, t: ticketOf(id), name: wanted }] });
    assert.equal(r.body.results[0].ok, true, oldName + " -> " + wanted);
    assert.equal(r.body.results[0].name, expect, oldName + " -> " + wanted);
    assert.equal(r.body.results[0].oldName, oldName);
    assert.equal(JSON.parse(h.patchLog[0].payload).name, expect);
  });
});

test("N4 bad ticket, folder, root, trashed, missing and bad id are per-item errors; others still rename", () => {
  const h = setup();
  const t = h.token();
  const rootId = "ROOT000001";
  h.cacheMap.set("root_id", rootId);
  const good1 = "GOODFILE001";
  const badTicket = "BADTICKET01";
  const folder = "FOLDER00001";
  const trashed = "TRASHED0001";
  const gone = "GONEFILE001";
  const good2 = "GOODFILE002";
  h.fileOf(good1, { name: "one.jpg" });
  h.fileOf(badTicket, { name: "bt.jpg" });
  h.fileOf(rootId, { name: ROOT_NAME, mimeType: FOLDER_MIME });
  h.fileOf(folder, { name: "dir", mimeType: FOLDER_MIME });
  h.fileOf(trashed, { name: "tr.jpg", trashed: true });
  h.fileStatus(gone, 404, {});
  h.fileOf(good2, { name: "two.jpg" });
  const items = [
    { id: good1, t: ticketOf(good1), name: "n1" },
    { id: badTicket, t: "0".repeat(32), name: "n" },
    { id: folder, t: ticketOf(folder), name: "n" },
    { id: rootId, t: ticketOf(rootId), name: "n" },
    { id: trashed, t: ticketOf(trashed), name: "n" },
    { id: gone, t: ticketOf(gone), name: "n" },
    { id: "../x", t: "t", name: "n" },
    { id: good2, t: ticketOf(good2), name: "n2" },
    { id: good1, t: ticketOf(good1), name: "n3" }
  ];
  const r = h.post({ action: "rename", token: t, items });
  assert.deepEqual(r.body, { ok: true, results: [
    { id: good1, ok: true, name: "n1.jpg", oldName: "one.jpg" },
    { id: badTicket, ok: false, error: "not_found" },
    { id: folder, ok: false, error: "not_found" },
    { id: rootId, ok: false, error: "not_found" },
    { id: trashed, ok: false, error: "not_found" },
    { id: gone, ok: false, error: "not_found" },
    { id: "../x", ok: false, error: "bad_id" },
    { id: good2, ok: true, name: "n2.jpg", oldName: "two.jpg" },
    { id: good1, ok: true, name: "n3.jpg", oldName: "one.jpg" }
  ] });
  assert.deepEqual(h.patchLog.map((p) => p.id), [good1, good2, good1]);
  assert.ok(!h.fetchCalls.some((c) => c.url.indexOf(badTicket) !== -1));
  assert.ok(!h.fetchCalls.some((c) => c.url.indexOf(rootId) !== -1));
});

test("N5 rename bad_items (0, 61, non-array), auth and not_configured with no fetch", () => {
  const h0 = setup("");
  assert.deepEqual(
    h0.post({ action: "rename", token: "x", items: [{ id: "FILE000001", t: "t", name: "a" }] }).body,
    { ok: false, error: "not_configured" }
  );
  const h = setup();
  const t = h.token();
  const one = { id: "FILE000001", t: ticketOf("FILE000001"), name: "a" };
  const many = [];
  for (let i = 0; i < 61; i += 1) {
    const id = "FILE" + String(i).padStart(6, "0");
    many.push({ id, t: ticketOf(id), name: "a" });
  }
  for (const items of [[], many, "x", null, undefined, {}, 5]) {
    assert.deepEqual(h.post({ action: "rename", token: t, items }).body, { ok: false, error: "bad_items" }, JSON.stringify(items));
  }
  assert.deepEqual(h.post({ action: "rename", items: [one] }).body, { ok: false, error: "auth" });
  assert.deepEqual(h.post({ action: "rename", token: "v1.9999999999999." + "a".repeat(64), items: [one] }).body, { ok: false, error: "auth" });
  assert.equal(h.fetchCalls.length + h0.fetchCalls.length, 0);
  assert.equal(h.patchLog.length, 0);
});

test("N6 rename bad_name for empty/cleaned-empty names, cleaned names are used, no fetch on bad_name", () => {
  const h = setup();
  const t = h.token();
  const id = "BADNAMEF001";
  h.fileOf(id, { name: "pic.jpg" });
  for (const name of ["", "   ", "///", "\\:*?\"<>|", "\u0001\u0002", null, undefined]) {
    const r = h.post({ action: "rename", token: t, items: [{ id, t: ticketOf(id), name }] });
    assert.deepEqual(r.body, { ok: true, results: [{ id, ok: false, error: "bad_name" }] }, JSON.stringify(name));
  }
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(h.patchLog.length, 0);
  const r2 = h.post({ action: "rename", token: t, items: [{ id, t: ticketOf(id), name: "  a/b:c   d  " }] });
  assert.deepEqual(r2.body.results[0], { id, ok: true, name: "abc d.jpg", oldName: "pic.jpg" });
  const id2 = "BADNAMEF002";
  h.fileOf(id2, { name: "pic.JPG" });
  const r3 = h.post({ action: "rename", token: t, items: [{ id: id2, t: ticketOf(id2), name: "x.JPG" }] });
  assert.deepEqual(r3.body.results[0], { id: id2, ok: true, name: "x.JPG", oldName: "pic.JPG" });
});

test("N7 rename per-item drive_<status> on GET and PATCH; 404 on PATCH is not_found; a throw is server", () => {
  const h = setup();
  const t = h.token();
  const a = "RENERRFILE1";
  const b = "RENERRFILE2";
  const c = "RENERRFILE3";
  h.fileStatus(a, 500, {});
  h.fileOf(b, { name: "b.jpg" });
  h.patchStatus(b, 403);
  h.fileOf(c, { name: "c.jpg" });
  h.patchStatus(c, 404);
  const r = h.post({ action: "rename", token: t, items: [
    { id: a, t: ticketOf(a), name: "x" },
    { id: b, t: ticketOf(b), name: "x" },
    { id: c, t: ticketOf(c), name: "x" }
  ] });
  assert.deepEqual(r.body.results, [
    { id: a, ok: false, error: "drive_500" },
    { id: b, ok: false, error: "drive_403" },
    { id: c, ok: false, error: "not_found" }
  ]);
  const h2 = setup();
  const t2 = h2.token();
  const d = "RENERRFILE4";
  h2.fileOf(d);
  h2.state.patchThrows = true;
  assert.deepEqual(
    h2.post({ action: "rename", token: t2, items: [{ id: d, t: ticketOf(d), name: "x" }] }).body,
    { ok: false, error: "server" }
  );
});

// --- backupStart (B) ---

const DEVICE = "0123456789abcdef0123456789abcdef";
const BACKUP_FOLDER = "สำรองข้อมูล";
const backupBody = (over = {}) => ({
  action: "backupStart",
  device: DEVICE,
  deviceName: "มือถือ",
  size: 12345,
  ...over
});
const backupListCall = (h) => h.fetchCalls.find((c) => c.url.indexOf(DRIVE + "/files?q=") === 0);
const backupFiles = (n) => Array.from({ length: n }, (_, i) => ({
  id: "BACKUPFILE" + String(i + 1).padStart(2, "0"),
  createdTime: "2026-12-" + String(28 - i).padStart(2, "0") + "T00:00:00.000Z"
}));

test("B1 bad device: missing, uppercase hex and 31 chars are bad_device with no fetch", () => {
  const missing = backupBody();
  delete missing.device;
  const bads = [
    missing,
    backupBody({ device: "0123456789ABCDEF0123456789abcdef" }),
    backupBody({ device: "0123456789abcdef0123456789abcde" }),
    backupBody({ device: 12345 }),
    backupBody({ device: "g123456789abcdef0123456789abcdef" }),
    backupBody({ device: DEVICE + "0" })
  ];
  for (const b of bads) {
    const h = setup();
    assert.deepEqual(h.post(b).body, { ok: false, error: "bad_device" });
    assert.equal(h.fetchCalls.length, 0);
    assert.equal(h.created.length, 0);
    assert.equal(h.patchLog.length, 0);
  }
});

test("B2 bad size: 0, 1.5, 209715201 and a string are bad_size before any Drive call", () => {
  for (const size of [0, 1.5, 209715201, "12345", -1, null]) {
    const h = setup();
    assert.deepEqual(h.post(backupBody({ size })).body, { ok: false, error: "bad_size" });
    assert.equal(h.fetchCalls.length, 0);
    assert.equal(h.created.length, 0);
    assert.equal(h.patchLog.length, 0);
  }
  const h1 = setup();
  assert.equal(h1.post(backupBody({ size: 1 })).body.ok, true);
  const h2 = setup();
  assert.equal(h2.post(backupBody({ size: 209715200 })).body.ok, true);
});

test("B3 folder chain and the default device name when deviceName is empty", () => {
  const h = setup();
  const b = backupBody();
  delete b.deviceName;
  const r = h.post(b);
  assert.equal(r.body.ok, true);
  assert.deepEqual(h.created.map((f) => f.name), [ROOT_NAME, BACKUP_FOLDER, "เครื่องนี้ · 012345"]);
  assert.equal(h.created[0].parentId, "root");
  assert.equal(h.created[1].parentId, h.created[0].id);
  assert.equal(h.created[2].parentId, h.created[1].id);
  assert.equal(r.body.folder, "อัปจากมือถือ/สำรองข้อมูล/เครื่องนี้ · 012345");
  const session = h.fetchCalls.find((c) => c.url === UPLOAD_URL);
  assert.deepEqual(JSON.parse(session.opts.payload).parents, [h.created[2].id]);

  const r2 = h.post(b);
  assert.equal(r2.body.ok, true);
  assert.equal(h.created.length, 3, "folders are reused on the second call");
  assert.equal(h.lock.waits.length, 6);
  assert.equal(h.lock.released, 6);
});

test("B4 deviceName is cleaned and cut to 40 chars; empty after cleaning uses the default", () => {
  const h = setup();
  const r = h.post(backupBody({ deviceName: "  โทรศัพท์/Joe:iPhone  " }));
  assert.equal(h.created[2].name, "โทรศัพท์JoeiPhone · 012345");
  assert.equal(r.body.folder, "อัปจากมือถือ/สำรองข้อมูล/โทรศัพท์JoeiPhone · 012345");

  const h2 = setup();
  h2.post(backupBody({ deviceName: "z".repeat(50) }));
  assert.equal(h2.created[2].name, "z".repeat(40) + " · 012345");

  for (const empty of ["", "   ", "///", null, undefined]) {
    const h3 = setup();
    const r3 = h3.post(backupBody({ deviceName: empty }));
    assert.equal(h3.created[2].name, "เครื่องนี้ · 012345");
    assert.equal(r3.body.folder, "อัปจากมือถือ/สำรองข้อมูล/เครื่องนี้ · 012345");
  }
});

test("B5 file name is cloudup-backup-<yyyy-MM-dd_HHmm>.json in Asia/Bangkok", () => {
  const h = setup();
  h.state.formatDate = (date, tz, fmt) => (fmt === "yyyy-MM-dd_HHmm" ? "2026-12-12_0935" : "2026-12-12");
  const r = h.post(backupBody());
  assert.equal(r.body.fileName, "cloudup-backup-2026-12-12_0935.json");
  const session = h.fetchCalls.find((c) => c.url === UPLOAD_URL);
  assert.equal(JSON.parse(session.opts.payload).name, "cloudup-backup-2026-12-12_0935.json");
  const fc = h.formatCalls.find((c) => c.fmt === "yyyy-MM-dd_HHmm");
  assert.ok(fc, "formatDate was called with yyyy-MM-dd_HHmm");
  assert.equal(fc.tz, "Asia/Bangkok");
  assert.equal(typeof fc.date.getTime, "function");
  assert.ok(Math.abs(fc.date.getTime() - Date.now()) < 60000);
});

test("B6 session POST carries name, parents, mimeType appProperties and JSON upload headers", () => {
  const h = setup();
  const r = h.post(backupBody({ size: 4096 }));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.uploadUrl, "https://upload.test/LOC1");
  assert.equal(r.body.fileName, "cloudup-backup-2026-12-12.json");
  assert.equal(r.body.pruned, 0);
  assert.equal(r.res.getMimeType(), "application/json");
  assert.ok(!r.text.includes(TOKEN));
  const sessions = h.fetchCalls.filter((c) => c.url === UPLOAD_URL);
  assert.equal(sessions.length, 1);
  const call = sessions[0];
  assert.equal(call.opts.method, "post");
  assert.equal(call.opts.contentType, "application/json; charset=UTF-8");
  assert.equal(call.opts.headers.Authorization, BEARER);
  assert.equal(call.opts.headers["X-Upload-Content-Type"], "application/json");
  assert.equal(call.opts.headers["X-Upload-Content-Length"], "4096");
  assert.equal(call.opts.headers.Origin, ORIGIN);
  assert.equal(call.opts.muteHttpExceptions, true);
  assert.deepEqual(JSON.parse(call.opts.payload), {
    name: "cloudup-backup-2026-12-12.json",
    parents: [h.created[2].id],
    mimeType: "application/json",
    appProperties: { cloudupBackup: DEVICE }
  });
});

test("B7 prune lists by appProperties newest first, keeps 9 and trashes the rest before the session", () => {
  const h = setup();
  h.state.backupList = { status: 200, body: { files: backupFiles(12) } };
  const r = h.post(backupBody());
  assert.equal(r.body.ok, true);
  assert.equal(r.body.pruned, 3);
  assert.deepEqual(h.patchLog.map((p) => p.id), ["BACKUPFILE10", "BACKUPFILE11", "BACKUPFILE12"]);
  for (const p of h.patchLog) {
    assert.equal(p.payload, '{"trashed":true}');
    assert.equal(p.contentType, "application/json");
    assert.equal(p.headers.Authorization, BEARER);
  }
  const list = backupListCall(h);
  assert.ok(list, "a files.list GET was made");
  const u = new URL(list.url);
  assert.equal(u.searchParams.get("q"),
    "appProperties has { key='cloudupBackup' and value='" + DEVICE + "' } and trashed = false");
  assert.equal(u.searchParams.get("orderBy"), "createdTime desc");
  assert.equal(u.searchParams.get("fields"), "files(id,createdTime)");
  assert.equal(u.searchParams.get("pageSize"), "100");
  assert.equal(list.opts.method, "get");
  assert.equal(list.opts.headers.Authorization, BEARER);
  assert.equal(list.opts.muteHttpExceptions, true);
  const listIdx = h.fetchCalls.indexOf(list);
  const sessionIdx = h.fetchCalls.findIndex((c) => c.url === UPLOAD_URL);
  const patchIdx = h.fetchCalls
    .map((c, i) => (c.opts && c.opts.method === "patch" ? i : -1))
    .filter((i) => i >= 0);
  assert.equal(patchIdx.length, 3);
  assert.ok(listIdx < sessionIdx, "list runs before the session POST");
  assert.ok(patchIdx.every((i) => i > listIdx && i < sessionIdx), "PATCHes run between list and session");

  const h9 = setup();
  h9.state.backupList = { status: 200, body: { files: backupFiles(9) } };
  const r9 = h9.post(backupBody());
  assert.equal(r9.body.pruned, 0);
  assert.equal(h9.patchLog.length, 0);

  const h10 = setup();
  h10.state.backupList = { status: 200, body: { files: backupFiles(10) } };
  const r10 = h10.post(backupBody());
  assert.equal(r10.body.pruned, 1);
  assert.deepEqual(h10.patchLog.map((p) => p.id), ["BACKUPFILE10"]);
});

test("B8 prune list failure is logged and ignored: ok with pruned 0 and no PATCH", () => {
  const h = setup();
  h.state.backupList = { status: 500, body: {} };
  const r = h.post(backupBody());
  assert.equal(r.body.ok, true);
  assert.equal(r.body.pruned, 0);
  assert.equal(h.patchLog.length, 0);
  assert.ok(h.consoleErrors.length >= 1);
  assert.equal(h.fetchCalls.filter((c) => c.url === UPLOAD_URL).length, 1);

  const h2 = setup();
  h2.state.backupListThrows = true;
  const r2 = h2.post(backupBody());
  assert.equal(r2.body.ok, true);
  assert.equal(r2.body.pruned, 0);
  assert.equal(h2.patchLog.length, 0);
  assert.ok(h2.consoleErrors.length >= 1);

  const h3 = setup();
  h3.state.backupList = { status: 200, body: "not json" };
  const r3 = h3.post(backupBody());
  assert.equal(r3.body.ok, true);
  assert.equal(r3.body.pruned, 0);
  assert.equal(h3.patchLog.length, 0);
});

test("B9 prune counts only files actually trashed; failing PATCHes are logged and ignored", () => {
  const h = setup();
  h.state.backupList = { status: 200, body: { files: backupFiles(12) } };
  h.patchStatus("BACKUPFILE10", 403);
  h.patchStatus("BACKUPFILE11", 404);
  const r = h.post(backupBody());
  assert.equal(r.body.ok, true);
  assert.equal(r.body.pruned, 1);
  assert.equal(h.patchLog.length, 3);
  assert.ok(h.consoleErrors.length >= 2);

  const h2 = setup();
  h2.state.backupList = { status: 200, body: { files: backupFiles(12) } };
  h2.state.patchThrows = true;
  const r2 = h2.post(backupBody());
  assert.equal(r2.body.ok, true);
  assert.equal(r2.body.pruned, 0);
  assert.equal(h2.patchLog.length, 3);
  assert.ok(h2.consoleErrors.length >= 1);

  const h3 = setup();
  h3.state.backupList = { status: 200, body: { files: [
    ...backupFiles(9), { id: "../evil" }, null, { id: "short" }, { id: "BACKUPFILE12" }
  ] } };
  const r3 = h3.post(backupBody());
  assert.equal(r3.body.ok, true);
  assert.equal(r3.body.pruned, 1);
  assert.deepEqual(h3.patchLog.map((p) => p.id), ["BACKUPFILE12"]);
});

test("B10 upload session non-200 is drive_<status>", () => {
  for (const status of [403, 500]) {
    const h = setup();
    h.state.respond = (url) => (url === UPLOAD_URL
      ? h.resOf(status, {})
      : h.resOf(200, { files: [] }));
    assert.deepEqual(h.post(backupBody()).body, { ok: false, error: "drive_" + status });
  }
});

test("B11 a 200 session without a Location header is drive_200; lowercase location is accepted", () => {
  const h = setup();
  h.state.respond = (url) => (url === UPLOAD_URL
    ? h.resOf(200, {}, {})
    : h.resOf(200, { files: [] }));
  assert.deepEqual(h.post(backupBody()).body, { ok: false, error: "drive_200" });

  const h2 = setup();
  h2.state.respond = (url) => (url === UPLOAD_URL
    ? h.resOf(200, {}, { location: "https://upload.test/LOW" })
    : h.resOf(200, { files: [] }));
  const r2 = h2.post(backupBody());
  assert.equal(r2.body.ok, true);
  assert.equal(r2.body.uploadUrl, "https://upload.test/LOW");
});

test("B12 doPost dispatches backupStart; other spellings are bad_action; constants match the contract", () => {
  const h = setup();
  const r = h.post(backupBody());
  assert.equal(r.body.ok, true);
  const before = h.fetchCalls.length;
  assert.deepEqual(h.post(backupBody({ action: "backupstart" })).body, { ok: false, error: "bad_action" });
  assert.equal(h.fetchCalls.length, before);
  assert.equal(vm.runInContext("BACKUP_FOLDER_NAME", h.ctx), BACKUP_FOLDER);
  assert.equal(vm.runInContext("BACKUP_KEEP", h.ctx), 10);
  assert.equal(vm.runInContext("BACKUP_MAX_SIZE", h.ctx), 209715200);
  assert.equal(vm.runInContext("BACKUP_DEFAULT_NAME", h.ctx), "เครื่องนี้");
  assert.equal(vm.runInContext("String(BACKUP_DEVICE_RE)", h.ctx), "/^[a-f0-9]{32}$/");
});

test("B13 a thrown error yields server and leaks nothing", () => {
  const h = setup();
  h.state.createThrows = true;
  const r = h.post(backupBody());
  assert.deepEqual(r.body, { ok: false, error: "server" });
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(h.consoleErrors.length, 1);
  assert.ok(!r.text.includes(TOKEN));

  const h2 = setup();
  h2.state.respond = (url) => {
    if (url === UPLOAD_URL) throw new Error("boom " + TOKEN);
    return h2.resOf(200, { files: [] });
  };
  const r2 = h2.post(backupBody());
  assert.deepEqual(r2.body, { ok: false, error: "server" });
  assert.ok(!r2.text.includes(TOKEN));
  assert.ok(!r2.text.includes("boom"));
  assert.equal(h2.consoleErrors.length, 1);
});
