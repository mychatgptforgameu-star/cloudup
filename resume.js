// resume.js — resume ledger: the upload session URL kept per file, so a
// transfer iOS froze on goes on after the page is visible again, or after
// Safari was closed and the same file is picked again.
// Pure module: `storage` is any localStorage-like object (getItem/setItem) and
// every access is guarded, like the rest of the storage code.

const LEDGER_KEY = "cloudup.resume";
const MAX_AGE = 6 * 24 * 60 * 60 * 1000; // Drive sessions live about a week
const MAX_ENTRIES = 200;
const EDGE = 65536; // fingerprint bytes at each end

function hex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function digest(algorithm, bytes) {
  return hex(await crypto.subtle.digest(algorithm, bytes));
}

// Identity of a picked file that survives a re-pick: name and size only.
// iOS hands a re-picked photo a new lastModified, so that is left out.
export async function resumeKey(file) {
  return digest("SHA-1", new TextEncoder().encode(`${file.name}|${file.size}`));
}

// Content fingerprint: the first and the last 64 KiB (the whole file when it
// is smaller). Bytes in the middle of a large file are not seen, on purpose.
export async function fingerprint(file) {
  const size = file.size;
  if (size <= 2 * EDGE) return digest("SHA-256", new Uint8Array(await file.arrayBuffer()));
  const head = new Uint8Array(await file.slice(0, EDGE).arrayBuffer());
  const tail = new Uint8Array(await file.slice(size - EDGE).arrayBuffer());
  const both = new Uint8Array(head.length + tail.length);
  both.set(head, 0);
  both.set(tail, head.length);
  return digest("SHA-256", both);
}

function parse(storage) {
  try {
    const raw = storage.getItem(LEDGER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function write(storage, ledger) {
  try {
    storage.setItem(LEDGER_KEY, JSON.stringify(ledger));
  } catch {
    /* storage may be blocked or full */
  }
}

// Drop entries past MAX_AGE and all but the newest MAX_ENTRIES.
function prune(ledger, now) {
  const keep = [];
  for (const [key, entry] of Object.entries(ledger)) {
    if (!entry || typeof entry !== "object") continue;
    if (!(Number(entry.t) >= now - MAX_AGE)) continue;
    keep.push([key, entry]);
  }
  keep.sort((a, b) => Number(a[1].t) - Number(b[1].t));
  return Object.fromEntries(keep.slice(-MAX_ENTRIES));
}

export function readLedger(storage, now = Date.now()) {
  return prune(parse(storage), now);
}

export function saveEntry(storage, rkey, entry, now = Date.now()) {
  if (!rkey || !entry || !entry.url) return;
  const ledger = prune(parse(storage), now);
  ledger[rkey] = { url: entry.url, size: entry.size, name: entry.name, fp: entry.fp, t: now };
  write(storage, prune(ledger, now));
}

export function dropEntry(storage, rkey) {
  if (!rkey) return;
  const ledger = parse(storage);
  if (!(rkey in ledger)) return;
  delete ledger[rkey];
  write(storage, ledger);
}

// The ledger entry for this file, but only when size and content both match.
export function findMatch(ledger, rkey, size, fp) {
  const entry = ledger && ledger[rkey];
  if (!entry) return null;
  if (Number(entry.size) !== Number(size)) return null;
  if (entry.fp !== fp) return null;
  return entry;
}
