import test from "node:test";
import assert from "node:assert/strict";
import {
  createMediaStore,
  blobToBase64,
  base64ToBlob,
  compressImage,
  MEDIA_DB,
  MEDIA_STORE,
} from "../planner/media.js";

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const blobOf = (bytes, type = "text/plain") => new Blob([bytes], { type });

test("constants", () => {
  assert.equal(MEDIA_DB, "cloudup.media");
  assert.equal(MEDIA_STORE, "blobs");
});

test("memory fallback without idb: put/get/keys/remove/clear", async () => {
  const store = createMediaStore(undefined);
  assert.equal(store.persistent, false);
  const id = await store.put(blobOf("one"));
  assert.match(id, /^m_[A-Za-z0-9_-]{1,64}$/);
  const got = await store.get(id);
  assert.ok(got instanceof Blob);
  assert.equal(await got.text(), "one");
  assert.deepEqual(await store.keys(), [id]);
  await store.remove(id);
  assert.equal(await store.get(id), null);
  const id2 = await store.put(blobOf("two"));
  await store.clear();
  assert.deepEqual(await store.keys(), []);
  assert.equal(await store.get(id2), null);
  assert.equal(store.persistent, false);
});

test("put rejects a non-blob", async () => {
  const store = createMediaStore(undefined);
  await assert.rejects(store.put("nope"), /not-blob/);
  await assert.rejects(store.put({ type: "text/plain" }), /not-blob/);
  await assert.rejects(store.put(null), /not-blob/);
});

test("remove of a missing id is fine", async () => {
  const store = createMediaStore(undefined);
  await store.remove("m_missing");
  await store.remove("m_missing");
  assert.deepEqual(await store.keys(), []);
});

test("base64 round trip for bytes 0..255", async () => {
  const bytes = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) bytes[i] = i;
  const b64 = await blobToBase64(blobOf(bytes, "application/octet-stream"));
  assert.equal(typeof b64, "string");
  const back = base64ToBlob(b64, "application/octet-stream");
  assert.deepEqual(await bytesOf(back), bytes);
});

test("base64 round trip for 100 KB", async () => {
  const bytes = new Uint8Array(100 * 1024);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 7) % 256;
  const b64 = await blobToBase64(blobOf(bytes, "image/png"));
  const back = base64ToBlob(b64, "image/png");
  assert.equal(back.type, "image/png");
  assert.deepEqual(await bytesOf(back), bytes);
});

test("base64ToBlob keeps the type and empty input is an empty blob", async () => {
  assert.equal(base64ToBlob("aGk=", "audio/webm").type, "audio/webm");
  assert.equal(await base64ToBlob("aGk=", "audio/webm").text(), "hi");
  assert.equal((await bytesOf(base64ToBlob("", "x/y"))).length, 0);
  assert.equal((await bytesOf(base64ToBlob(undefined, "x/y"))).length, 0);
});

test("exportMany skips unknown ids and keeps type plus data", async () => {
  const store = createMediaStore(undefined);
  const id = await store.put(blobOf("hello", "text/plain"));
  const out = await store.exportMany([id, "m_unknown", 42]);
  assert.deepEqual(Object.keys(out), [id]);
  assert.equal(out[id].type, "text/plain");
  assert.equal(base64ToBlob(out[id].data, out[id].type).size, 5);
  assert.deepEqual(await store.exportMany(undefined), {});
  assert.deepEqual(await store.exportMany([]), {});
});

test("exportMany uses octet-stream for a blob without type", async () => {
  const store = createMediaStore(undefined);
  const id = await store.put(new Blob(["raw"]));
  const out = await store.exportMany([id]);
  assert.equal(out[id].type, "application/octet-stream");
});

test("importMany skips bad keys and bad entries and returns the count", async () => {
  const store = createMediaStore(undefined);
  const good = await blobToBase64(blobOf("ok", "text/plain"));
  const count = await store.importMany({
    m_good: { type: "text/plain", data: good },
    "no-prefix": { type: "text/plain", data: good },
    "m_has space": { type: "text/plain", data: good },
    [`m_${"a".repeat(65)}`]: { type: "text/plain", data: good },
    m_nodata: { type: "text/plain" },
    m_badtype: { type: 5, data: good },
    m_notobj: "nope",
  });
  assert.equal(count, 1);
  assert.deepEqual(await store.keys(), ["m_good"]);
  assert.equal(await store.importMany(undefined), 0);
});

test("export then import into a second store gives identical bytes and type", async () => {
  const a = createMediaStore(undefined);
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 255]);
  const id = await a.put(blobOf(bytes, "image/webp"));
  const dump = await a.exportMany([id]);
  const b = createMediaStore(undefined);
  assert.equal(await b.importMany(dump), 1);
  const back = await b.get(id);
  assert.equal(back.type, "image/webp");
  assert.deepEqual(await bytesOf(back), bytes);
});

test("a fake idb whose open() throws falls back to memory and keeps working", async () => {
  const throwing = { open() { throw new Error("idb broken"); } };
  const store = createMediaStore(throwing);
  const id = await store.put(blobOf("still here"));
  assert.equal(await (await store.get(id)).text(), "still here");
  assert.equal(store.persistent, false);
  assert.deepEqual(await store.keys(), [id]);
  await store.remove(id);
  assert.deepEqual(await store.keys(), []);
  assert.equal((await store.exportMany([id])).constructor, Object);
});

test("a fake idb whose request errors asynchronously also falls back", async () => {
  const failing = {
    open() {
      const req = {};
      setTimeout(() => {
        req.error = new Error("open failed");
        req.onerror();
      }, 0);
      return req;
    },
  };
  const store = createMediaStore(failing);
  const id = await store.put(blobOf("x"));
  assert.equal(await (await store.get(id)).text(), "x");
  assert.equal(store.persistent, false);
});

test("compressImage passes a non-decodable file through when small, throws when huge", async () => {
  const small = blobOf("not really an image");
  assert.equal(await compressImage(small), small);
  const big = new Blob([new Uint8Array(9 * 1024 * 1024)]);
  await assert.rejects(compressImage(big), /image-too-big/);
});
