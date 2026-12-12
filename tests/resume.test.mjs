import test from "node:test";
import assert from "node:assert/strict";
import { resumeKey, fingerprint, readLedger, saveEntry, dropEntry, findMatch } from "../resume.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1700000000000;
const KEY = "cloudup.resume";

function fakeStorage(initial = null) {
  const data = new Map();
  if (initial !== null) data.set(KEY, initial);
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    raw: () => data.get(KEY),
  };
}

function makeFile(size, name = "f.bin") {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) bytes[i] = i % 251;
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  blob.name = name;
  blob.lastModified = 1700000000000;
  return blob;
}

const entry = (n) => ({ url: `https://mock.upload/session/${n}`, size: 10, name: "f.bin", fp: "fp" });

test("readLedger drops entries older than six days", () => {
  const storage = fakeStorage(
    JSON.stringify({
      fresh: { ...entry(1), t: NOW - 1000 },
      edge: { ...entry(2), t: NOW - 6 * DAY + 1000 },
      stale: { ...entry(3), t: NOW - 6 * DAY - 1000 },
    })
  );
  const ledger = readLedger(storage, NOW);
  assert.deepEqual(Object.keys(ledger).sort(), ["edge", "fresh"]);
});

test("readLedger keeps at most 200 entries, oldest dropped", () => {
  const all = {};
  for (let i = 0; i < 205; i += 1) all[`k${i}`] = { ...entry(i), t: NOW - 205 + i };
  const ledger = readLedger(fakeStorage(JSON.stringify(all)), NOW);
  assert.equal(Object.keys(ledger).length, 200);
  assert.equal(ledger.k0, undefined);
  assert.equal(ledger.k4, undefined);
  assert.ok(ledger.k5);
  assert.ok(ledger.k204);
});

test("saveEntry prunes and caps too", () => {
  const storage = fakeStorage();
  for (let i = 0; i < 201; i += 1) saveEntry(storage, `k${i}`, entry(i), NOW + i);
  const ledger = JSON.parse(storage.raw());
  assert.equal(Object.keys(ledger).length, 200);
  assert.equal(ledger.k0, undefined);
  assert.equal(ledger.k200.t, NOW + 200);
});

test("saveEntry stores only url, size, name, fp and t", () => {
  const storage = fakeStorage();
  saveEntry(storage, "r", { ...entry(1), extra: "drop me" }, NOW);
  assert.deepEqual(JSON.parse(storage.raw()).r, {
    url: "https://mock.upload/session/1",
    size: 10,
    name: "f.bin",
    fp: "fp",
    t: NOW,
  });
});

test("dropEntry removes one entry and leaves the rest", () => {
  const storage = fakeStorage(JSON.stringify({ a: { ...entry(1), t: NOW }, b: { ...entry(2), t: NOW } }));
  dropEntry(storage, "a");
  assert.deepEqual(Object.keys(JSON.parse(storage.raw())), ["b"]);
});

test("findMatch needs both size and fingerprint", () => {
  const ledger = { r: { ...entry(1), t: NOW } };
  assert.equal(findMatch(ledger, "r", 10, "fp"), ledger.r);
  assert.equal(findMatch(ledger, "r", 11, "fp"), null);
  assert.equal(findMatch(ledger, "r", 10, "other"), null);
  assert.equal(findMatch(ledger, "missing", 10, "fp"), null);
  assert.equal(findMatch(null, "r", 10, "fp"), null);
});

test("corrupt JSON reads as an empty ledger", () => {
  assert.deepEqual(readLedger(fakeStorage("{not json"), NOW), {});
  assert.deepEqual(readLedger(fakeStorage("[]"), NOW), {});
  assert.deepEqual(readLedger(fakeStorage("null"), NOW), {});
});

test("a storage that throws never throws out of the module", () => {
  const broken = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("full");
    },
  };
  assert.deepEqual(readLedger(broken, NOW), {});
  assert.doesNotThrow(() => saveEntry(broken, "r", entry(1), NOW));
  assert.doesNotThrow(() => dropEntry(broken, "r"));
});

test("resumeKey depends on name and size only", async () => {
  const a = await resumeKey(makeFile(5, "one.jpg"));
  const b = await resumeKey(makeFile(5, "one.jpg"));
  const c = await resumeKey(makeFile(6, "one.jpg"));
  const d = await resumeKey(makeFile(5, "two.jpg"));
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.match(a, /^[0-9a-f]{40}$/);
});

test("fingerprint changes on a first-byte or last-byte change, small file", async () => {
  const before = await fingerprint(makeFile(1000));
  const first = makeFile(1000);
  first.bytes = null;
  const head = new Uint8Array(await first.arrayBuffer());
  head[0] ^= 0xff;
  const headFile = new Blob([head]);
  headFile.name = first.name;
  assert.notEqual(await fingerprint(headFile), before);

  const tail = new Uint8Array(await makeFile(1000).arrayBuffer());
  tail[999] ^= 0xff;
  const tailFile = new Blob([tail]);
  tailFile.name = "f.bin";
  assert.notEqual(await fingerprint(tailFile), before);
});

test("fingerprint: 300 KiB file, first and last byte change it, byte 150000 does not", async () => {
  const size = 300 * 1024;
  const source = new Uint8Array(await makeFile(size).arrayBuffer());
  const base = await fingerprint(new Blob([source]));

  const head = source.slice();
  head[0] ^= 0xff;
  assert.notEqual(await fingerprint(new Blob([head])), base);

  const tail = source.slice();
  tail[size - 1] ^= 0xff;
  assert.notEqual(await fingerprint(new Blob([tail])), base);

  // 150000 is past the first 65536 and before the last 65536: not seen.
  const middle = source.slice();
  middle[150000] ^= 0xff;
  assert.equal(await fingerprint(new Blob([middle])), base);
});
