import { test } from "node:test";
import assert from "node:assert/strict";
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

function setup() {
  const folders = [];
  const hash = new Map();
  const created = [];
  const fetchCalls = [];
  const consoleErrors = [];
  const lock = { waits: [], released: 0 };
  const state = { lockThrows: false, createThrows: false, respond: null };
  const out = { text: null };

  function makeFolder(id, name, parentId) {
    return {
      id,
      name,
      parentId,
      getId: () => id,
      getName: () => name,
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
        const f = makeFolder("f" + folders.length, n, id);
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
        if (state.respond) return state.respond();
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({ Location: "https://upload.test/LOC1" })
        };
      }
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
    Utilities: { formatDate: () => "2026-12-12" },
    console: {
      error: (m) => consoleErrors.push(String(m)),
      log: () => {}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "Code.js" });

  function post(body) {
    const e = body === undefined ? undefined : { postData: { contents: JSON.stringify(body) } };
    const res = sandbox.doPost(e);
    return { text: out.text, body: JSON.parse(out.text), res };
  }

  function seed(parentId, name) {
    const f = makeFolder("s" + folders.length, name, parentId);
    folders.push(f);
    return f;
  }

  return { ctx: sandbox, hash, post, seed, created, fetchCalls, consoleErrors, lock, state };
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
  assert.deepEqual(h.post(okBody({ action: "list" })).body, { ok: false, error: "bad_action" });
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
