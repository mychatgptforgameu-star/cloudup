import test from "node:test";
import assert from "node:assert/strict";
import { login, listFolder, fetchThumbs, getLink } from "../server.js";
import { TOKEN_KEY, THUMB_BATCH, THUMB_SIZE, PREVIEW_SIZE, formatSize, chunk, errorText, fileKind, createBrowser } from "../browse.js";
import { createFetch } from "../mock.js";

const ENDPOINT = "https://script.google.com/macros/s/ABC/exec";
const TOKEN = "v1.9999999999999." + "a".repeat(64);
const FOLDER_MIME = "application/vnd.google-apps.folder";

const json = (body) => new Response(JSON.stringify(body), { status: 200 });
const answer = (over) => ({ ok: true, folderId: null, items: [], nextPageToken: null, ...over });

function recorder(handler) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push({ url, options });
    return handler(url, options, calls);
  };
  fetchFn.calls = calls;
  return fetchFn;
}

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function fakeApi(over = {}) {
  const calls = { login: [], list: [], thumbs: [], link: [] };
  const api = {
    login: async (password) => {
      calls.login.push([password]);
      return { ok: true, token: TOKEN, expiresAt: 1 };
    },
    list: async (token, folder, pageToken) => {
      calls.list.push([token, folder, pageToken]);
      return answer();
    },
    thumbs: async (token, files, size) => {
      calls.thumbs.push([token, files, size]);
      return { ok: true, thumbs: {} };
    },
    link: async (token, file) => {
      calls.link.push([token, file]);
      return { ok: true, url: "https://x/y", name: "a", size: 1, expiresAt: null };
    },
    ...over,
  };
  api.calls = calls;
  return api;
}

function fileItem(id, over = {}) {
  return { id, t: "t" + id, name: id, kind: "file", mimeType: "image/jpeg", size: 1, hasThumb: true, ...over };
}

function browserFor(api, storage) {
  let changes = 0;
  const browser = createBrowser({ api, storage, onChange: () => (changes += 1) });
  browser.changes = () => changes;
  return browser;
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

// --- Q: the four server calls (contract C1-C4) -----------------------------

test("Q1 login posts the C1 body once", async () => {
  const fetchFn = recorder(() => json({ ok: true, token: TOKEN, expiresAt: 1 }));
  const data = await login({ endpoint: ENDPOINT, fetchFn, password: "pw 1" });
  assert.equal(data.ok, true);
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.deepEqual(JSON.parse(call.options.body), { action: "login", password: "pw 1" });
});

test("Q2 listFolder posts folderId, t and pageToken", async () => {
  const fetchFn = recorder(() => json(answer()));
  await listFolder({ endpoint: ENDPOINT, fetchFn, token: TOKEN, folder: { id: "F1", t: "t1" }, pageToken: "P2" });
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.deepEqual(JSON.parse(call.options.body), {
    action: "list",
    token: TOKEN,
    folderId: "F1",
    t: "t1",
    pageToken: "P2",
  });
});

test("Q3 fetchThumbs posts only id and t per file", async () => {
  const fetchFn = recorder(() => json({ ok: true, thumbs: {} }));
  await fetchThumbs({ endpoint: ENDPOINT, fetchFn, token: TOKEN, files: [
    { id: "A", t: "ta", extra: 1 },
    { id: "B", t: "tb" },
  ] });
  assert.equal(fetchFn.calls.length, 1);
  assert.deepEqual(JSON.parse(fetchFn.calls[0].options.body), {
    action: "thumbs",
    token: TOKEN,
    files: [{ id: "A", t: "ta" }, { id: "B", t: "tb" }],
  });
});

test("Q6 fetchThumbs passes size through and leaves it out when absent", async () => {
  const fetchFn = recorder(() => json({ ok: true, thumbs: {} }));
  await fetchThumbs({ endpoint: ENDPOINT, fetchFn, token: TOKEN, files: [{ id: "A", t: "ta" }], size: 1200 });
  assert.deepEqual(JSON.parse(fetchFn.calls[0].options.body), {
    action: "thumbs",
    token: TOKEN,
    files: [{ id: "A", t: "ta" }],
    size: 1200,
  });
  await fetchThumbs({ endpoint: ENDPOINT, fetchFn, token: TOKEN, files: [{ id: "A", t: "ta" }] });
  assert.deepEqual(Object.keys(JSON.parse(fetchFn.calls[1].options.body)), ["action", "token", "files"]);
});

test("Q4 getLink posts the C4 body and resolves the JSON", async () => {
  const fetchFn = recorder(() => json({ ok: true, url: "https://x", name: "a", size: 1, expiresAt: null }));
  const data = await getLink({ endpoint: ENDPOINT, fetchFn, token: TOKEN, file: { id: "A", t: "ta" } });
  assert.equal(data.expiresAt, null);
  assert.equal(fetchFn.calls.length, 1);
  assert.deepEqual(JSON.parse(fetchFn.calls[0].options.body), { action: "link", token: TOKEN, id: "A", t: "ta" });
});

test("Q5 listFolder root first page has exactly action and token", async () => {
  const fetchFn = recorder(() => json(answer()));
  await listFolder({ endpoint: ENDPOINT, fetchFn, token: TOKEN, folder: null, pageToken: null });
  assert.deepEqual(Object.keys(JSON.parse(fetchFn.calls[0].options.body)), ["action", "token"]);
});

// --- M: the browser model --------------------------------------------------

test("M1 start with empty storage stays on login and calls nothing", async () => {
  const api = fakeApi();
  const browser = browserFor(api, fakeStorage());
  await browser.start();
  assert.equal(browser.state.view, "login");
  assert.equal(api.calls.login.length + api.calls.list.length + api.calls.thumbs.length + api.calls.link.length, 0);
});

test("M2 start with a stored token loads the root", async () => {
  const api = fakeApi({
    list: async (token, folder, pageToken) => {
      api.calls.list.push([token, folder, pageToken]);
      return answer({ items: [fileItem("A")] });
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  assert.equal(browser.state.view, "list");
  assert.deepEqual(api.calls.list, [[TOKEN, null, null]]);
  assert.deepEqual(browser.state.items.map((i) => i.id), ["A"]);
});

test("M3 login ok stores the token and loads the root", async () => {
  const api = fakeApi();
  const storage = fakeStorage();
  const browser = browserFor(api, storage);
  await browser.login("pw");
  assert.equal(TOKEN_KEY, "cloudup.token");
  assert.equal(storage.map.get(TOKEN_KEY), TOKEN);
  assert.equal(browser.state.view, "list");
  assert.deepEqual(api.calls.list, [[TOKEN, null, null]]);
});

test("M4 bad_password keeps login and leaves storage empty", async () => {
  const api = fakeApi({ login: async () => ({ ok: false, error: "bad_password" }) });
  const storage = fakeStorage();
  const browser = browserFor(api, storage);
  await browser.login("pw");
  assert.equal(browser.state.error, "bad_password");
  assert.equal(browser.state.view, "login");
  assert.equal(storage.map.size, 0);
});

test("M5 locked is shown", async () => {
  const api = fakeApi({ login: async () => ({ ok: false, error: "locked" }) });
  const browser = browserFor(api, fakeStorage());
  await browser.login("pw");
  assert.equal(browser.state.error, "locked");
});

test("M6 open lists that folder and replaces the items", async () => {
  const api = fakeApi({
    list: async (token, folder, pageToken) => {
      api.calls.list.push([token, folder, pageToken]);
      return answer({ items: [fileItem("IN")], nextPageToken: null });
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.open({ id: "F1", t: "tf", name: "sub" });
  assert.deepEqual(api.calls.list[1], [TOKEN, { id: "F1", t: "tf" }, null]);
  assert.equal(browser.state.stack.length, 1);
  assert.deepEqual(browser.state.items.map((i) => i.id), ["IN"]);
});

test("M7 up at depth 1 returns true and reloads the root, then false with no call", async () => {
  const api = fakeApi();
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.open({ id: "F1", t: "tf", name: "sub" });
  const callsBefore = api.calls.list.length;
  assert.equal(await browser.up(), true);
  assert.deepEqual(api.calls.list[callsBefore], [TOKEN, null, null]);
  const after = api.calls.list.length;
  assert.equal(await browser.up(), false);
  assert.equal(api.calls.list.length, after);
});

test("M8 more follows the page token, appends, then stops", async () => {
  const api = fakeApi({
    list: async (token, folder, pageToken) => {
      api.calls.list.push([token, folder, pageToken]);
      if (api.calls.list.length === 1) return answer({ items: [fileItem("A")], nextPageToken: "P2" });
      return answer({ items: [fileItem("B")], nextPageToken: null });
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.more();
  assert.equal(api.calls.list.length, 2);
  assert.equal(api.calls.list[1][2], "P2");
  assert.deepEqual(browser.state.items.map((i) => i.id), ["A", "B"]);
  assert.equal(browser.state.nextPageToken, null);
  await browser.more();
  assert.equal(api.calls.list.length, 2);
});

test("M9 list auth drops the token and shows login", async () => {
  const api = fakeApi({ list: async () => ({ ok: false, error: "auth" }) });
  const storage = fakeStorage({ [TOKEN_KEY]: TOKEN });
  const browser = browserFor(api, storage);
  await browser.start();
  assert.equal(storage.map.has(TOKEN_KEY), false);
  assert.equal(browser.state.view, "login");
  assert.equal(browser.state.error, "auth");
});

test("M10 loadThumbs batches 20/20/5 of files with thumbs and does nothing twice", async () => {
  const items = [];
  for (let i = 0; i < 45; i += 1) items.push(fileItem("F" + i));
  for (let i = 0; i < 5; i += 1) items.push(fileItem("D" + i, { kind: "folder", mimeType: FOLDER_MIME, hasThumb: false }));
  for (let i = 0; i < 3; i += 1) items.push(fileItem("N" + i, { hasThumb: false }));
  const api = fakeApi({
    list: async () => answer({ items }),
    thumbs: async (token, files, size) => {
      api.calls.thumbs.push([token, files, size]);
      const thumbs = {};
      for (const f of files) thumbs[f.id] = "data:image/png;base64,AA";
      return { ok: true, thumbs };
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.loadThumbs();
  assert.deepEqual(api.calls.thumbs.map(([, files]) => files.length), [20, 20, 5]);
  for (const [, files] of api.calls.thumbs) {
    for (const f of files) assert.deepEqual(Object.keys(f), ["id", "t"]);
  }
  assert.equal(browser.state.thumbs.size, 45);
  await browser.loadThumbs();
  assert.equal(api.calls.thumbs.length, 3);
  assert.equal(THUMB_BATCH, 20);
  for (const [, , size] of api.calls.thumbs) assert.equal(size, THUMB_SIZE);
});

test("M11 a rejected thumbs batch stores the earlier one and sends no more", async () => {
  const items = [];
  for (let i = 0; i < 45; i += 1) items.push(fileItem("F" + i));
  let n = 0;
  const api = fakeApi({
    list: async () => answer({ items }),
    thumbs: async (token, files, size) => {
      api.calls.thumbs.push([token, files, size]);
      n += 1;
      if (n === 2) throw new Error("boom");
      const thumbs = {};
      for (const f of files) thumbs[f.id] = "data:image/png;base64,AA";
      return { ok: true, thumbs };
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.loadThumbs();
  assert.equal(browser.state.thumbs.size, 20);
  assert.equal(api.calls.thumbs.length, 2);
  assert.equal(browser.state.error, null);
});

test("M11b preview asks with size 1200 for one file and caches the answer for a second tap", async () => {
  const slow = deferred();
  const api = fakeApi({
    thumbs: async (token, files, size) => {
      api.calls.thumbs.push([token, files, size]);
      return slow.promise;
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  const item = fileItem("A");
  const first = browser.preview(item);
  const second = browser.preview(item);
  assert.equal(api.calls.thumbs.length, 1, "a double tap is one request");
  assert.deepEqual(api.calls.thumbs[0][1], [{ id: "A", t: "tA" }]);
  assert.equal(api.calls.thumbs[0][2], PREVIEW_SIZE);
  slow.resolve({ ok: true, thumbs: { A: "data:image/png;base64,BB" } });
  assert.equal(await first, "data:image/png;base64,BB");
  assert.equal(await second, "data:image/png;base64,BB");
  assert.equal(await browser.preview(item), "data:image/png;base64,BB");
  assert.equal(api.calls.thumbs.length, 1, "a cached preview costs nothing");
});

test("M11c a failed preview is null and a later tap asks again", async () => {
  let n = 0;
  const api = fakeApi({
    thumbs: async (token, files, size) => {
      api.calls.thumbs.push([token, files, size]);
      n += 1;
      if (n === 1) throw new Error("boom");
      return { ok: true, thumbs: { A: "data:image/png;base64,CC" } };
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  const item = fileItem("A");
  assert.equal(await browser.preview(item), null);
  assert.equal(browser.state.error, null);
  assert.equal(await browser.preview(item), "data:image/png;base64,CC");
  assert.equal(api.calls.thumbs.length, 2);
});

test("M11d an ok answer with null or a non-image value is null, an auth error logs out", async () => {
  let answer = { ok: true, thumbs: { A: null } };
  const api = fakeApi({
    thumbs: async () => answer,
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  assert.equal(await browser.preview(fileItem("A")), null);
  answer = { ok: true, thumbs: { A: "https://x/y.jpg" } };
  assert.equal(await browser.preview(fileItem("A")), null);
  answer = { ok: false, error: "auth" };
  assert.equal(await browser.preview(fileItem("A")), null);
  assert.equal(browser.state.view, "login");
});

test("M12 getLink stores url and a null expiresAt", async () => {
  const api = fakeApi({ link: async () => ({ ok: true, url: "https://dl/1", name: "a", size: 3, expiresAt: null }) });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.getLink({ id: "A", t: "ta" });
  assert.deepEqual(browser.state.links.get("A"), { url: "https://dl/1", expiresAt: null });
});

test("M13 not_found shows the error and stores no link", async () => {
  const api = fakeApi({ link: async () => ({ ok: false, error: "not_found" }) });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  await browser.getLink({ id: "A", t: "ta" });
  assert.equal(browser.state.error, "not_found");
  assert.equal(browser.state.links.size, 0);
});

test("M14 an older folder answer does not replace the newer one", async () => {
  const slow = deferred();
  const api = fakeApi({
    list: async (token, folder) => {
      if (folder && folder.id === "A") return slow.promise;
      if (folder && folder.id === "B") return answer({ items: [fileItem("BI")] });
      return answer();
    },
  });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  const first = browser.open({ id: "A", t: "ta", name: "A" });
  await browser.open({ id: "B", t: "tb", name: "B" });
  slow.resolve(answer({ items: [fileItem("AI")] }));
  await first;
  assert.deepEqual(browser.state.items.map((i) => i.id), ["BI"]);
});

test("M15 logout clears the token and the lists", async () => {
  const api = fakeApi({ list: async () => answer({ items: [fileItem("A")] }) });
  const storage = fakeStorage({ [TOKEN_KEY]: TOKEN });
  const browser = browserFor(api, storage);
  await browser.start();
  browser.logout();
  assert.equal(storage.map.has(TOKEN_KEY), false);
  assert.equal(browser.state.view, "login");
  assert.equal(browser.state.items.length, 0);
});

test("M16 a rejected list sets network and keeps the view", async () => {
  const api = fakeApi({ list: async () => { throw new Error("offline"); } });
  const browser = browserFor(api, fakeStorage({ [TOKEN_KEY]: TOKEN }));
  await browser.start();
  assert.equal(browser.state.error, "network");
  assert.equal(browser.state.view, "list");
});

// --- P: pure helpers -------------------------------------------------------

test("P1 formatSize", () => {
  assert.equal(formatSize(0), "0 B");
  assert.equal(formatSize(1023), "1023 B");
  assert.equal(formatSize(1024), "1 KB");
  assert.equal(formatSize(1048575), "1024 KB");
  assert.equal(formatSize(1048576), "1.0 MB");
  assert.equal(formatSize(5242880), "5.0 MB");
  assert.equal(formatSize(1073741824), "1.00 GB");
  assert.equal(formatSize(5368709120), "5.00 GB");
  assert.equal(formatSize(null), "");
});

test("P2 chunk", () => {
  assert.deepEqual(chunk(Array.from({ length: 45 }, (_, i) => i), 20).map((c) => c.length), [20, 20, 5]);
  assert.deepEqual(chunk([], 20), []);
});

test("P3 errorText", () => {
  assert.equal(errorText("bad_password"), "รหัสไม่ถูกต้อง");
  assert.equal(errorText("locked"), "ใส่รหัสผิดหลายครั้ง รอ 10 นาทีแล้วลองใหม่");
  assert.equal(errorText("auth"), "หมดเวลา กรุณาใส่รหัสอีกครั้ง");
  assert.equal(errorText("not_configured"), "ยังไม่ได้ตั้งรหัสที่เซิร์ฟเวอร์");
  assert.equal(errorText("not_found"), "ไม่พบไฟล์นี้แล้ว");
  assert.equal(errorText("no_download"), "ไฟล์นี้โหลดกลับไม่ได้");
  assert.equal(errorText("network"), "เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง");
  const last = "เซิร์ฟเวอร์มีปัญหา ลองใหม่อีกครั้ง";
  assert.equal(errorText("drive_500"), last);
  assert.equal(errorText("zzz"), last);
});

test("P4 fileKind", () => {
  assert.equal(fileKind("image/jpeg"), "image");
  assert.equal(fileKind("video/mp4"), "video");
  assert.equal(fileKind("application/pdf"), "file");
  assert.equal(fileKind(FOLDER_MIME), "folder");
  assert.equal(fileKind(undefined), "file");
});

// --- X: the mock browser server -------------------------------------------

const MOCK_ENDPOINT = "https://script.google.com/macros/s/MOCK/exec";

test("X1 mock login accepts MOCK-pass after normalisation", async () => {
  const fetchFn = createFetch();
  const data = await login({ endpoint: MOCK_ENDPOINT, fetchFn, password: "MOCK-pass" });
  assert.equal(data.ok, true);
  assert.match(data.token, /^v1\.9999999999999\.0{64}$/);
});

test("X2 mock login rejects a wrong password", async () => {
  const fetchFn = createFetch();
  const data = await login({ endpoint: MOCK_ENDPOINT, fetchFn, password: "x" });
  assert.deepEqual(data, { ok: false, error: "bad_password" });
});

test("X3 mock tree: root folders, three files, a link of the first", async () => {
  const fetchFn = createFetch();
  const { token } = await login({ endpoint: MOCK_ENDPOINT, fetchFn, password: "mock-pass" });
  const root = await listFolder({ endpoint: MOCK_ENDPOINT, fetchFn, token, folder: null, pageToken: null });
  assert.equal(root.ok, true);
  assert.equal(root.items.filter((item) => item.kind === "folder").length, 2);

  const dated = root.items.find((item) => item.name === "2026-12-12");
  const datedPage = await listFolder({ endpoint: MOCK_ENDPOINT, fetchFn, token, folder: dated, pageToken: null });
  assert.equal(datedPage.items.length, 1);

  const inner = datedPage.items[0];
  const page = await listFolder({ endpoint: MOCK_ENDPOINT, fetchFn, token, folder: inner, pageToken: null });
  assert.equal(page.items.length, 3);
  assert.equal(page.items.filter((item) => item.kind === "file").length, 3);

  const linkAnswer = await getLink({
    endpoint: MOCK_ENDPOINT,
    fetchFn,
    token,
    file: { id: page.items[0].id, t: page.items[0].t },
  });
  assert.equal(linkAnswer.ok, true);
  assert.ok(linkAnswer.url.startsWith("https://drive.google.com/"));
});

test("X4 mock thumbs take size 320 and 1200 and reject other sizes or two files at 1200", async () => {
  const fetchFn = createFetch();
  const { token } = await login({ endpoint: MOCK_ENDPOINT, fetchFn, password: "mock-pass" });
  const file = { id: "file-img-0001", t: "t" };
  const small = await fetchThumbs({ endpoint: MOCK_ENDPOINT, fetchFn, token, files: [file], size: 320 });
  assert.equal(small.ok, true);
  assert.match(small.thumbs["file-img-0001"], /^data:image\/png;base64,/);
  const big = await fetchThumbs({ endpoint: MOCK_ENDPOINT, fetchFn, token, files: [file], size: 1200 });
  assert.equal(big.ok, true);
  assert.match(big.thumbs["file-img-0001"], /^data:image\/png;base64,/);
  const bad = await fetchThumbs({ endpoint: MOCK_ENDPOINT, fetchFn, token, files: [file], size: 640 });
  assert.deepEqual(bad, { ok: false, error: "bad_request" });
  const two = await fetchThumbs({ endpoint: MOCK_ENDPOINT, fetchFn, token, files: [file, file], size: 1200 });
  assert.deepEqual(two, { ok: false, error: "bad_request" });
});
