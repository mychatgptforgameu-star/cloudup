import test from "node:test";
import assert from "node:assert/strict";
import { startUpload, trashFile } from "../server.js";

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
