import test from "node:test";
import assert from "node:assert/strict";
import { startUpload, startBackup, trashFile, searchFiles, renameFiles } from "../server.js";

const ENDPOINT = "https://script.google.com/macros/s/ABC/exec";
const SESSION = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=U1";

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

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const args = (fetchFn, extra = {}) => ({
  endpoint: ENDPOINT,
  fetchFn,
  fileName: "a.jpg",
  mimeType: "image/jpeg",
  size: 3,
  sender: "ต้น",
  ...extra,
});

test("ok response resolves with the upload URL", async () => {
  const fetchFn = recorder(() => json({ ok: true, uploadUrl: SESSION, folder: "x/y/z" }));
  const url = await startUpload(args(fetchFn));
  assert.equal(url, SESSION);
});

test("ok:false throws start:<error>", async () => {
  const fetchFn = recorder(() => json({ ok: false, error: "no_quota" }));
  await assert.rejects(startUpload(args(fetchFn)), /^Error: start:no_quota$/);
});

test("non-2xx throws start:http_<status>", async () => {
  const fetchFn = recorder(() => new Response("", { status: 502 }));
  await assert.rejects(startUpload(args(fetchFn)), /start:http_502/);
});

test("bad JSON throws start:bad_response", async () => {
  const fetchFn = recorder(() => new Response("<html>oops</html>", { status: 200 }));
  await assert.rejects(startUpload(args(fetchFn)), /start:bad_response/);
});

test("missing uploadUrl throws start:bad_response", async () => {
  const fetchFn = recorder(() => json({ ok: true, folder: "x/y/z" }));
  await assert.rejects(startUpload(args(fetchFn)), /start:bad_response/);
});

test("request is a POST with text/plain and the documented body", async () => {
  const fetchFn = recorder(() => json({ ok: true, uploadUrl: SESSION }));
  await startUpload(args(fetchFn));
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.equal(call.options.redirect, "follow");
  assert.deepEqual(JSON.parse(call.options.body), {
    action: "start",
    fileName: "a.jpg",
    mimeType: "image/jpeg",
    size: 3,
    sender: "ต้น",
  });
});

test("0-byte size and empty sender are sent as given", async () => {
  const fetchFn = recorder(() => json({ ok: true, uploadUrl: SESSION }));
  await startUpload(args(fetchFn, { size: 0, sender: "" }));
  const body = JSON.parse(fetchFn.calls[0].options.body);
  assert.equal(body.size, 0);
  assert.equal(body.sender, "");
});

const backupArgs = (fetchFn, extra = {}) => ({
  endpoint: ENDPOINT,
  fetchFn,
  device: "a".repeat(32),
  deviceName: "ต้น",
  size: 120,
  ...extra,
});

test("startBackup ok resolves the upload URL and posts the documented body", async () => {
  const fetchFn = recorder(() => json({ ok: true, uploadUrl: SESSION, folder: "f", fileName: "cloudup-backup-x.json", pruned: 0 }));
  const url = await startBackup(backupArgs(fetchFn));
  assert.equal(url, SESSION);
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.equal(call.options.redirect, "follow");
  assert.deepEqual(JSON.parse(call.options.body), {
    action: "backupStart",
    device: "a".repeat(32),
    deviceName: "ต้น",
    size: 120,
  });
});

test("startBackup ok:false throws backup:<error>", async () => {
  const fetchFn = recorder(() => json({ ok: false, error: "bad_device" }));
  await assert.rejects(startBackup(backupArgs(fetchFn)), /^Error: backup:bad_device$/);
  const fetchFn2 = recorder(() => json({ ok: false }));
  await assert.rejects(startBackup(backupArgs(fetchFn2)), /^Error: backup:unknown$/);
});

test("startBackup non-2xx throws backup:http_<status>", async () => {
  const fetchFn = recorder(() => new Response("", { status: 502 }));
  await assert.rejects(startBackup(backupArgs(fetchFn)), /^Error: backup:http_502$/);
});

test("startBackup bad JSON throws backup:bad_response", async () => {
  const fetchFn = recorder(() => new Response("<html>oops</html>", { status: 200 }));
  await assert.rejects(startBackup(backupArgs(fetchFn)), /backup:bad_response/);
});

test("startBackup missing uploadUrl throws backup:bad_response", async () => {
  const fetchFn = recorder(() => json({ ok: true, folder: "x/y/z" }));
  await assert.rejects(startBackup(backupArgs(fetchFn)), /backup:bad_response/);
  const fetchFn2 = recorder(() => json(null));
  await assert.rejects(startBackup(backupArgs(fetchFn2)), /backup:bad_response/);
});

const trashArgs = (fetchFn, extra = {}) => ({
  endpoint: ENDPOINT,
  fetchFn,
  token: "v1.9999999999999." + "a".repeat(64),
  file: { id: "F1", t: "t1" },
  ...extra,
});

test("trashFile posts the trash body and resolves the JSON", async () => {
  const fetchFn = recorder(() => json({ ok: true, id: "F1" }));
  const data = await trashFile(trashArgs(fetchFn));
  assert.equal(data.ok, true);
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.equal(call.options.redirect, "follow");
  assert.deepEqual(JSON.parse(call.options.body), { action: "trash", token: trashArgs(fetchFn).token, id: "F1", t: "t1" });
});

test("trashFile resolves an ok:false answer instead of throwing", async () => {
  const fetchFn = recorder(() => json({ ok: false, error: "not_found" }));
  const data = await trashFile(trashArgs(fetchFn));
  assert.deepEqual(data, { ok: false, error: "not_found" });
});

test("trashFile throws trash:http_<status> on a non-2xx", async () => {
  const fetchFn = recorder(() => new Response("", { status: 500 }));
  await assert.rejects(trashFile(trashArgs(fetchFn)), /^Error: trash:http_500$/);
});

test("trashFile throws trash:bad_response on bad JSON", async () => {
  const fetchFn = recorder(() => new Response("<html>", { status: 200 }));
  await assert.rejects(trashFile(trashArgs(fetchFn)), /trash:bad_response/);
});

const TOKEN = trashArgs(() => null).token;

test("searchFiles posts the search body and resolves the JSON", async () => {
  const fetchFn = recorder(() => json({ ok: true, items: [{ id: "F1", name: "a.jpg", path: "2026-12-14" }], more: false }));
  const data = await searchFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, q: "jpg" });
  assert.equal(data.ok, true);
  assert.equal(data.items.length, 1);
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.equal(call.options.redirect, "follow");
  assert.deepEqual(JSON.parse(call.options.body), { action: "search", token: TOKEN, q: "jpg" });
});

test("searchFiles resolves an ok:false answer instead of throwing", async () => {
  const fetchFn = recorder(() => json({ ok: false, error: "bad_query" }));
  const data = await searchFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, q: "" });
  assert.deepEqual(data, { ok: false, error: "bad_query" });
});

test("searchFiles throws search:http_<status> on a non-2xx", async () => {
  const fetchFn = recorder(() => new Response("", { status: 503 }));
  await assert.rejects(searchFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, q: "a" }), /^Error: search:http_503$/);
});

test("searchFiles throws search:bad_response on bad JSON", async () => {
  const fetchFn = recorder(() => new Response("<html>", { status: 200 }));
  await assert.rejects(searchFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, q: "a" }), /search:bad_response/);
});

test("renameFiles posts the rename body with only id, t and name per item", async () => {
  const fetchFn = recorder(() => json({ ok: true, results: [{ id: "F1", ok: true, name: "b.jpg", oldName: "a.jpg" }] }));
  const data = await renameFiles({
    endpoint: ENDPOINT,
    fetchFn,
    token: TOKEN,
    items: [
      { id: "F1", t: "t1", name: "b.jpg", oldName: "a.jpg" },
      { id: "F2", t: "t2", name: "d.jpg", oldName: "c.jpg" },
    ],
  });
  assert.equal(data.ok, true);
  assert.equal(data.results.length, 1);
  assert.equal(fetchFn.calls.length, 1);
  const call = fetchFn.calls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.equal(call.options.redirect, "follow");
  assert.deepEqual(JSON.parse(call.options.body), {
    action: "rename",
    token: TOKEN,
    items: [
      { id: "F1", t: "t1", name: "b.jpg" },
      { id: "F2", t: "t2", name: "d.jpg" },
    ],
  });
});

test("renameFiles resolves an ok:false answer instead of throwing", async () => {
  const fetchFn = recorder(() => json({ ok: false, error: "bad_items" }));
  const data = await renameFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, items: [{ id: "F1", t: "t1", name: "b.jpg" }] });
  assert.deepEqual(data, { ok: false, error: "bad_items" });
});

test("renameFiles throws rename:http_<status> on a non-2xx", async () => {
  const fetchFn = recorder(() => new Response("", { status: 500 }));
  await assert.rejects(
    renameFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, items: [{ id: "F1", t: "t1", name: "b.jpg" }] }),
    /^Error: rename:http_500$/,
  );
});

test("renameFiles throws rename:bad_response on bad JSON", async () => {
  const fetchFn = recorder(() => new Response("<html>", { status: 200 }));
  await assert.rejects(
    renameFiles({ endpoint: ENDPOINT, fetchFn, token: TOKEN, items: [{ id: "F1", t: "t1", name: "b.jpg" }] }),
    /rename:bad_response/,
  );
});
