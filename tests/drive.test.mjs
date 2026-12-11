import test from "node:test";
import assert from "node:assert/strict";
import {
  ROOT_FOLDER_NAME,
  alreadyUploaded,
  ensureFolder,
  ensureUploadFolder,
  escapeQuery,
  fileKey,
  localDateKey,
} from "../drive.js";

const FILES_URL = "https://www.googleapis.com/drive/v3/files";

function recorder(handler) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push({ url, options });
    return handler(url, options, calls);
  };
  fetchFn.calls = calls;
  return fetchFn;
}

function qOf(call) {
  return new URL(call.url).searchParams.get("q");
}

test("escapeQuery escapes backslash then apostrophe", () => {
  assert.equal(escapeQuery("it's"), "it\\'s");
  assert.equal(escapeQuery("a\\b"), "a\\\\b");
  assert.equal(escapeQuery("x\\'y"), "x\\\\\\'y");
});

test("localDateKey is local YYYY-MM-DD", () => {
  assert.equal(localDateKey(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
  assert.equal(localDateKey(new Date(2026, 11, 31)), "2026-12-31");
});

test("ensureFolder reuses an existing folder", async () => {
  const fetchFn = recorder(() => new Response(JSON.stringify({ files: [{ id: "REUSE", name: ROOT_FOLDER_NAME }] }), { status: 200 }));
  const id = await ensureFolder("tok", fetchFn);
  assert.equal(id, "REUSE");
  assert.equal(fetchFn.calls.filter((c) => c.options.method === "POST").length, 0);
});

test("ensureFolder creates when nothing is found", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response(JSON.stringify({ id: "NEW" }), { status: 200 });
    return new Response(JSON.stringify({ files: [] }), { status: 200 });
  });
  const id = await ensureFolder("tok", fetchFn);
  assert.equal(id, "NEW");
  const post = fetchFn.calls.find((c) => c.options.method === "POST");
  assert.equal(post.url, FILES_URL);
  assert.deepEqual(JSON.parse(post.options.body), {
    name: ROOT_FOLDER_NAME,
    mimeType: "application/vnd.google-apps.folder",
  });
});

test("folder search query is encoded with the Thai name and folder mime", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response(JSON.stringify({ id: "MADE" }), { status: 200 });
    return new Response(JSON.stringify({ files: [] }), { status: 200 });
  });
  await ensureFolder("tok", fetchFn, "it's");
  const q = qOf(fetchFn.calls[0]);
  assert.match(q, /name='it\\'s'/);
  assert.match(q, /mimeType='application\/vnd\.google-apps\.folder'/);
  assert.match(q, /trashed=false/);
  assert.equal(fetchFn.calls[0].options.headers.Authorization, "Bearer tok");
});

test("ensureUploadFolder makes the root then a dated child and reuses both", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") {
      const body = JSON.parse(options.body);
      return new Response(JSON.stringify({ id: body.parents ? "DAY" : "ROOT" }), { status: 200 });
    }
    return new Response(JSON.stringify({ files: [] }), { status: 200 });
  });
  const date = new Date(2026, 1, 3);
  const first = await ensureUploadFolder("tok", fetchFn, date);
  assert.deepEqual(first, { rootId: "ROOT", dayId: "DAY" });
  const dayPost = fetchFn.calls.filter((c) => c.options.method === "POST")[1];
  assert.deepEqual(JSON.parse(dayPost.options.body).parents, ["ROOT"]);

  const reuseFetch = recorder((url) => {
    const q = qOf({ url });
    const name = /name='([^']+)'/.exec(q)[1];
    return new Response(JSON.stringify({ files: [{ id: name.startsWith("2026") ? "DAY2" : "ROOT2", name }] }), { status: 200 });
  });
  const second = await ensureUploadFolder("tok", reuseFetch, date);
  assert.deepEqual(second, { rootId: "ROOT2", dayId: "DAY2" });
  assert.equal(reuseFetch.calls.filter((c) => c.options.method === "POST").length, 0);
});

test("fileKey is a stable 40-hex SHA-1 that changes with the name", async () => {
  const a = { name: "a.jpg", size: 10, lastModified: 1 };
  const b = { name: "b.jpg", size: 10, lastModified: 1 };
  const keyA = await fileKey(a);
  assert.match(keyA, /^[0-9a-f]{40}$/);
  assert.equal(await fileKey(a), keyA);
  assert.notEqual(await fileKey(b), keyA);
});

test("alreadyUploaded is true when a matching file exists", async () => {
  const fetchFn = recorder(() => new Response(JSON.stringify({ files: [{ id: "hit" }] }), { status: 200 }));
  const found = await alreadyUploaded("tok", "ROOT", "abc123", fetchFn);
  assert.equal(found, true);
  const q = qOf(fetchFn.calls[0]);
  assert.match(q, /appProperties has \{ key='cu' and value='abc123' \}/);
  assert.match(q, /'ROOT' in parents/);
  assert.match(q, /trashed=false/);
  assert.equal(fetchFn.calls[0].options.headers.Authorization, "Bearer tok");
});

test("alreadyUploaded is false on an empty result", async () => {
  const fetchFn = recorder(() => new Response(JSON.stringify({ files: [] }), { status: 200 }));
  assert.equal(await alreadyUploaded("tok", null, "abc123", fetchFn), false);
  assert.doesNotMatch(qOf(fetchFn.calls[0]), /in parents/);
});

test("a failed search throws", async () => {
  const fetchFn = recorder(() => new Response("", { status: 403 }));
  await assert.rejects(() => ensureFolder("tok", fetchFn), /HTTP 403/);
  await assert.rejects(() => alreadyUploaded("tok", "ROOT", "k", fetchFn), /HTTP 403/);
});
