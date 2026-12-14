import test from "node:test";
import assert from "node:assert/strict";
import { uploadFile, normalizeChunkSize } from "../uploader.js";

const UPLOAD_PREFIX = "https://www.googleapis.com/upload/drive/v3/files";
const SESSION = "https://mock.upload/session/1";
const noSleep = async () => {};
const MiB = 1024 * 1024;

function makeFile(size, name = "f.bin", type = "application/octet-stream") {
  const blob = new Blob([new Uint8Array(size)], { type });
  blob.name = name;
  blob.lastModified = 1700000000000;
  return blob;
}

function recorder(handler) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    const call = { url, options };
    calls.push(call);
    return handler(url, options, calls);
  };
  fetchFn.calls = calls;
  return fetchFn;
}

const puts = (fetchFn) => fetchFn.calls.filter((c) => c.options.method === "PUT");
const posts = (fetchFn) => fetchFn.calls.filter((c) => c.options.method === "POST");

test("init request carries the documented headers and body", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response(JSON.stringify({ id: "id-1" }), { status: 200 });
  });
  const file = makeFile(1, "photo.jpg", "image/jpeg");
  const result = await uploadFile({
    file,
    folderId: "FOLDER",
    token: "tok",
    fetchFn,
    sleep: noSleep,
    appProperties: { cu: "abc" },
  });
  assert.equal(result.status, "done");
  const init = posts(fetchFn)[0];
  assert.ok(init.url.startsWith(UPLOAD_PREFIX));
  assert.equal(init.options.headers.Authorization, "Bearer tok");
  assert.equal(init.options.headers["Content-Type"], "application/json; charset=UTF-8");
  assert.equal(init.options.headers["X-Upload-Content-Type"], "image/jpeg");
  assert.equal(init.options.headers["X-Upload-Content-Length"], "1");
  const body = JSON.parse(init.options.body);
  assert.deepEqual(body, { name: "photo.jpg", parents: ["FOLDER"], mimeType: "image/jpeg", appProperties: { cu: "abc" } });
});

test("missing Location header fails", async () => {
  const fetchFn = recorder(() => new Response("", { status: 200 }));
  const result = await uploadFile({ file: makeFile(3), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "failed");
  assert.match(result.error, /Location/);
});

test("zero-byte file: one PUT with bytes */0 and an empty body", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response(JSON.stringify({ id: "id-0" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(0), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "done");
  assert.equal(result.id, "id-0");
  assert.equal(puts(fetchFn).length, 1);
  assert.equal(puts(fetchFn)[0].options.headers["Content-Range"], "bytes */0");
  assert.equal(puts(fetchFn)[0].options.body.size, 0);
});

test("1-byte file: a single one-byte chunk", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response(JSON.stringify({ id: "id-1b" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(1), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "done");
  assert.equal(puts(fetchFn).length, 1);
  assert.equal(puts(fetchFn)[0].options.headers["Content-Range"], "bytes 0-0/1");
  assert.equal(puts(fetchFn)[0].options.body.size, 1);
});

test("exactly 8 MiB: one full chunk, no extras", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response(JSON.stringify({ id: "id-8" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(8 * MiB), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "done");
  assert.equal(puts(fetchFn).length, 1);
  assert.equal(puts(fetchFn)[0].options.headers["Content-Range"], `bytes 0-${8 * MiB - 1}/${8 * MiB}`);
});

test("8 MiB + 1: second chunk is one byte, ranges line up", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const start = Number(/bytes (\d+)-(\d+)\//.exec(options.headers["Content-Range"])[1]);
    const end = Number(/bytes (\d+)-(\d+)\//.exec(options.headers["Content-Range"])[2]);
    if (end >= 8 * MiB) return new Response(JSON.stringify({ id: "id-8b" }), { status: 200 });
    return new Response("", { status: 308, headers: { Range: `bytes=0-${end}` } });
  });
  const size = 8 * MiB + 1;
  const result = await uploadFile({ file: makeFile(size), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "done");
  const sent = puts(fetchFn);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].options.headers["Content-Range"], `bytes 0-${8 * MiB - 1}/${size}`);
  assert.equal(sent[1].options.headers["Content-Range"], `bytes ${8 * MiB}-${8 * MiB}/${size}`);
  assert.equal(sent[1].options.body.size, 1);
});

test("20 MiB: three chunks, sizes 8+8+4 MiB", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const end = Number(/bytes (\d+)-(\d+)\//.exec(options.headers["Content-Range"])[2]);
    if (end >= 20 * MiB - 1) return new Response(JSON.stringify({ id: "id-20" }), { status: 200 });
    return new Response("", { status: 308, headers: { Range: `bytes=0-${end}` } });
  });
  const size = 20 * MiB;
  const result = await uploadFile({ file: makeFile(size), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "done");
  const sent = puts(fetchFn);
  assert.equal(sent.length, 3);
  assert.equal(sent[0].options.headers["Content-Range"], `bytes 0-${8 * MiB - 1}/${size}`);
  assert.equal(sent[1].options.headers["Content-Range"], `bytes ${8 * MiB}-${16 * MiB - 1}/${size}`);
  assert.equal(sent[2].options.headers["Content-Range"], `bytes ${16 * MiB}-${size - 1}/${size}`);
  assert.equal(sent[2].options.body.size, size - 16 * MiB);
});

test("308 with a readable Range resumes after the reported byte", async () => {
  const chunk = 256 * 1024;
  const size = chunk * 2;
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const start = Number(/bytes (\d+)-/.exec(options.headers["Content-Range"])[1]);
    if (start === 0) return new Response("", { status: 308, headers: { Range: `bytes=0-${chunk - 1}` } });
    return new Response(JSON.stringify({ id: "id-r" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(size), folderId: "F", token: "t", fetchFn, sleep: noSleep, chunkSize: chunk });
  assert.equal(result.status, "done");
  assert.equal(puts(fetchFn).length, 2);
  assert.equal(puts(fetchFn)[1].options.headers["Content-Range"], `bytes ${chunk}-${size - 1}/${size}`);
});

test("308 without a readable Range resumes by the chunk just sent", async () => {
  const chunk = 256 * 1024;
  const size = chunk * 2;
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const start = Number(/bytes (\d+)-/.exec(options.headers["Content-Range"])[1]);
    if (start === 0) return new Response("", { status: 308 });
    return new Response(JSON.stringify({ id: "id-nr" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(size), folderId: "F", token: "t", fetchFn, sleep: noSleep, chunkSize: chunk });
  assert.equal(result.status, "done");
  assert.equal(puts(fetchFn).length, 2);
  assert.equal(puts(fetchFn)[1].options.headers["Content-Range"], `bytes ${chunk}-${size - 1}/${size}`);
});

test("503 is retried with exponential backoff then succeeds", async () => {
  let failed = false;
  const sleeps = [];
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    if (!failed) {
      failed = true;
      return new Response("", { status: 503 });
    }
    return new Response(JSON.stringify({ id: "id-503" }), { status: 200 });
  });
  const result = await uploadFile({
    file: makeFile(10),
    folderId: "F",
    token: "t",
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.status, "done");
  assert.deepEqual(sleeps, [1000]);
});

test("repeated network errors end in a status query that resumes", async () => {
  const chunk = 256 * 1024;
  const size = chunk * 2;
  let chunkFailures = 0;
  let resumed = false;
  const sleeps = [];
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const range = options.headers["Content-Range"];
    if (range === `bytes */${size}`) {
      return new Response("", { status: 308, headers: { Range: `bytes=0-${chunk - 1}` } });
    }
    if (!resumed && chunkFailures < 6) {
      chunkFailures += 1;
      throw new Error("network down");
    }
    if (range === `bytes ${chunk}-${size - 1}/${size}`) {
      resumed = true;
      return new Response(JSON.stringify({ id: "id-net" }), { status: 200 });
    }
    return new Response("", { status: 308 });
  });
  const result = await uploadFile({
    file: makeFile(size),
    folderId: "F",
    token: "t",
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    chunkSize: chunk,
  });
  assert.equal(result.status, "done");
  assert.equal(result.id, "id-net");
  // Every network error now runs a status query first (D1), so the backoff of
  // the first error restarts after each resync that makes no progress.
  assert.deepEqual(sleeps, [1000, 1000, 2000, 4000, 8000, 16000]);
  const statusQueries = puts(fetchFn).filter((c) => c.options.headers["Content-Range"] === `bytes */${size}`);
  assert.equal(statusQueries.length, 6);
  assert.ok(!statusQueries[0].options.body);
});

test("401 pauses with needAuth and keeps the session URL for resume", async () => {
  let first = true;
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    if (first) {
      first = false;
      return new Response("", { status: 401 });
    }
    return new Response(JSON.stringify({ id: "id-401" }), { status: 200 });
  });
  const file = makeFile(12);
  const paused = await uploadFile({ file, folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(paused.status, "needAuth");
  assert.equal(paused.sessionUrl, SESSION);
  const resumed = await uploadFile({ file, folderId: "F", token: "t2", fetchFn, sleep: noSleep, sessionUrl: paused.sessionUrl });
  assert.equal(resumed.status, "done");
  assert.equal(resumed.id, "id-401");
  assert.equal(posts(fetchFn).length, 1);
});

test("404 on a chunk restarts from a fresh init", async () => {
  let inits = 0;
  let firstPut = true;
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") {
      inits += 1;
      return new Response("", { status: 200, headers: { Location: `https://mock.upload/session/${inits}` } });
    }
    if (url.endsWith("/1") && firstPut) {
      firstPut = false;
      return new Response("", { status: 404 });
    }
    return new Response(JSON.stringify({ id: "id-404" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(5), folderId: "F", token: "t", fetchFn, sleep: noSleep });
  assert.equal(result.status, "done");
  assert.equal(inits, 2);
  const sent = puts(fetchFn);
  assert.ok(sent[0].url.endsWith("/1"));
  assert.ok(sent[1].url.endsWith("/2"));
});

test("non-retryable 400 fails at once", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response("", { status: 400 });
  });
  const sleeps = [];
  const result = await uploadFile({
    file: makeFile(4),
    folderId: "F",
    token: "t",
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.status, "failed");
  assert.match(result.error, /400/);
  assert.deepEqual(sleeps, []);
});

test("chunk size is rounded down to a 256 KiB multiple", async () => {
  assert.equal(normalizeChunkSize(100000), 256 * 1024);
  assert.equal(normalizeChunkSize(8 * 1024 * 1024), 8 * 1024 * 1024);
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response(JSON.stringify({ id: "x" }), { status: 200 });
  });
  await uploadFile({ file: makeFile(300000), folderId: "F", token: "t", fetchFn, sleep: noSleep, chunkSize: 100000 });
  assert.equal(puts(fetchFn)[0].options.headers["Content-Range"], "bytes 0-262143/300000");
});

test("progress is reported up to the total size", async () => {
  const seen = [];
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    return new Response(JSON.stringify({ id: "id-p" }), { status: 200 });
  });
  const result = await uploadFile({
    file: makeFile(64),
    folderId: "F",
    token: "t",
    fetchFn,
    sleep: noSleep,
    onProgress: (loaded, total) => seen.push([loaded, total]),
  });
  assert.equal(result.status, "done");
  assert.deepEqual(seen, [[64, 64]]);
});

test("progress is reported after every chunk, not only at the end", async () => {
  const seen = [];
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(options.headers["Content-Range"]);
    if (Number(m[2]) + 1 < Number(m[3])) return new Response("", { status: 308, headers: { Range: `bytes=0-${m[2]}` } });
    return new Response(JSON.stringify({ id: "id-c" }), { status: 200 });
  });
  const result = await uploadFile({
    file: makeFile(600000),
    folderId: "F",
    token: "t",
    fetchFn,
    sleep: noSleep,
    chunkSize: 262144,
    onProgress: (loaded, total) => seen.push([loaded, total]),
  });
  assert.equal(result.status, "done");
  assert.deepEqual(seen, [[262144, 600000], [524288, 600000], [600000, 600000]]);
});

test("startSession is used instead of the Drive init POST", async () => {
  const fetchFn = recorder(() => new Response(JSON.stringify({ id: "id-ss" }), { status: 200 }));
  let started = 0;
  const startSession = async () => {
    started += 1;
    return SESSION;
  };
  const result = await uploadFile({ file: makeFile(4), fetchFn, sleep: noSleep, startSession });
  assert.equal(result.status, "done");
  assert.equal(started, 1);
  assert.equal(posts(fetchFn).length, 0);
  assert.equal(puts(fetchFn).length, 1);
  assert.equal(puts(fetchFn)[0].url, SESSION);
});

test("no token and startSession: no Authorization header on any request", async () => {
  const fetchFn = recorder((url, options) => {
    const start = Number(/bytes (\d+)-/.exec(options.headers["Content-Range"])[1]);
    if (start === 0) return new Response("", { status: 308, headers: { Range: "bytes=0-0" } });
    return new Response(JSON.stringify({ id: "id-noauth" }), { status: 200 });
  });
  const result = await uploadFile({
    file: makeFile(3),
    fetchFn,
    sleep: noSleep,
    chunkSize: 256 * 1024,
    startSession: async () => SESSION,
  });
  assert.equal(result.status, "done");
  assert.equal(puts(fetchFn).length, 2);
  for (const call of fetchFn.calls) assert.equal(call.options.headers.Authorization, undefined);
});

test("a throwing startSession fails with its message", async () => {
  const fetchFn = recorder(() => new Response(JSON.stringify({ id: "x" }), { status: 200 }));
  const result = await uploadFile({
    file: makeFile(2),
    fetchFn,
    sleep: noSleep,
    startSession: async () => {
      throw new Error("start:http_500");
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.error, "start:http_500");
});

test("startSession is retried for a restart and a 0-byte file uses it too", async () => {
  const fetchFn = recorder((url, options) => {
    if (url === SESSION && options.headers["Content-Range"] === "bytes */0") {
      return new Response(JSON.stringify({ id: "id-empty" }), { status: 200 });
    }
    return new Response("", { status: 404 });
  });
  let started = 0;
  const startSession = async () => {
    started += 1;
    return SESSION;
  };
  const result = await uploadFile({ file: makeFile(0), fetchFn, sleep: noSleep, startSession });
  assert.equal(result.status, "done");
  assert.equal(result.id, "id-empty");
  assert.equal(started, 1);
  assert.equal(posts(fetchFn).length, 0);
});

// --- R1: network errors resync, a passed-in session URL resumes -----------

function statusQueryCount(fetchFn, size) {
  return puts(fetchFn).filter((c) => c.options.headers["Content-Range"] === `bytes */${size}`).length;
}

test("a thrown fetch mid-file: the next call is a status query and upload resumes there", async () => {
  const chunk = 256 * 1024;
  const size = chunk * 2;
  let thrown = false;
  const fetchFn = recorder((url, options) => {
    if (options.method === "POST") return new Response("", { status: 200, headers: { Location: SESSION } });
    const range = options.headers["Content-Range"];
    if (range === `bytes */${size}`) return new Response("", { status: 308, headers: { Range: `bytes=0-${chunk - 1}` } });
    if (!thrown) {
      thrown = true;
      throw new Error("network down");
    }
    return new Response(JSON.stringify({ id: "id-heal" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(size), folderId: "F", token: "t", fetchFn, sleep: noSleep, chunkSize: chunk });
  assert.equal(result.status, "done");
  assert.equal(result.id, "id-heal");
  const sent = puts(fetchFn);
  assert.equal(sent.length, 3);
  assert.equal(sent[1].options.headers["Content-Range"], `bytes */${size}`);
  assert.ok(!sent[1].options.body);
  assert.equal(sent[2].options.headers["Content-Range"], `bytes ${chunk}-${size - 1}/${size}`);
  assert.equal(sent[2].options.body.size, chunk);
});

test("a passed-in session URL: the first call is a status query and the upload resumes at its offset", async () => {
  const chunk = 256 * 1024;
  const size = chunk * 2;
  const fetchFn = recorder((url, options) => {
    const range = options.headers["Content-Range"];
    if (range === `bytes */${size}`) return new Response("", { status: 308, headers: { Range: `bytes=0-${chunk - 1}` } });
    return new Response(JSON.stringify({ id: "id-ps" }), { status: 200 });
  });
  const result = await uploadFile({
    file: makeFile(size),
    folderId: "F",
    token: "t",
    fetchFn,
    sleep: noSleep,
    chunkSize: chunk,
    sessionUrl: SESSION,
  });
  assert.equal(result.status, "done");
  assert.equal(fetchFn.calls[0].options.method, "PUT");
  assert.equal(fetchFn.calls[0].url, SESSION);
  assert.equal(fetchFn.calls[0].options.headers["Content-Range"], `bytes */${size}`);
  assert.equal(puts(fetchFn).length, 2);
  assert.equal(puts(fetchFn)[1].options.headers["Content-Range"], `bytes ${chunk}-${size - 1}/${size}`);
});

test("a passed-in session answered 200: done with no chunk PUT", async () => {
  const fetchFn = recorder((url, options) => {
    assert.equal(options.headers["Content-Range"], "bytes */10");
    return new Response(JSON.stringify({ id: "id-done" }), { status: 200 });
  });
  const result = await uploadFile({ file: makeFile(10), fetchFn, sleep: noSleep, sessionUrl: SESSION });
  assert.equal(result.status, "done");
  assert.equal(result.id, "id-done");
  assert.equal(fetchFn.calls.length, 1);
});

test("a passed-in session answered 404: a new session starts and onSession gets it", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.headers["Content-Range"] === "bytes */4") return new Response("", { status: 404 });
    return new Response(JSON.stringify({ id: "id-new" }), { status: 200 });
  });
  const seen = [];
  const result = await uploadFile({
    file: makeFile(4),
    fetchFn,
    sleep: noSleep,
    sessionUrl: "https://mock.upload/session/gone",
    startSession: async () => SESSION,
    onSession: (url) => seen.push(url),
  });
  assert.equal(result.status, "done");
  assert.deepEqual(seen, [SESSION]);
  assert.equal(puts(fetchFn)[1].url, SESSION);
});

test("a failed result carries the session URL", async () => {
  const fetchFn = recorder((url, options) => {
    if (options.headers["Content-Range"] === "bytes */4") return new Response("", { status: 308 });
    return new Response("", { status: 400 });
  });
  const result = await uploadFile({ file: makeFile(4), fetchFn, sleep: noSleep, sessionUrl: SESSION });
  assert.equal(result.status, "failed");
  assert.match(result.error, /400/);
  assert.equal(result.sessionUrl, SESSION);
});

test("onSession is called once for a normal upload", async () => {
  const fetchFn = recorder(() => new Response(JSON.stringify({ id: "x" }), { status: 200 }));
  const seen = [];
  const result = await uploadFile({
    file: makeFile(2),
    fetchFn,
    sleep: noSleep,
    startSession: async () => SESSION,
    onSession: (url) => seen.push(url),
  });
  assert.equal(result.status, "done");
  assert.deepEqual(seen, [SESSION]);
});

test("aborts do not count toward MAX_ATTEMPTS: a long run of aborts still completes", async () => {
  const chunk = 256 * 1024;
  const size = chunk * 2;
  let aborts = 0;
  const sleeps = [];
  const fetchFn = recorder((url, options) => {
    const range = options.headers["Content-Range"];
    if (range === `bytes */${size}`) return new Response("", { status: 308, headers: { Range: `bytes=0-${chunk - 1}` } });
    if (aborts < 8) {
      aborts += 1;
      throw new DOMException("aborted", "AbortError");
    }
    return new Response(JSON.stringify({ id: "id-ab" }), { status: 200 });
  });
  const result = await uploadFile({
    file: makeFile(size),
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    chunkSize: chunk,
    startSession: async () => SESSION,
  });
  assert.equal(result.status, "done", result.error);
  assert.equal(aborts, 8);
  assert.deepEqual(sleeps, []);
  assert.equal(statusQueryCount(fetchFn, size), 8);
});
