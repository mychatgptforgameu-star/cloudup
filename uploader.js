// uploader.js — Google Drive resumable upload logic.
// Pure module: every network call and every wait goes through injected
// `fetchFn` and `sleep`, so it runs the same in the browser and in tests.
// Never reads a whole file into memory: chunk bodies are file.slice() Blobs.

const UPLOAD_URL =
  "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 6; // failed attempts on the same offset before the status query
const MAX_RESTARTS = 1; // hard restarts from init after a 404
const MIN_CHUNK = 256 * 1024;
const DEFAULT_CHUNK = 8 * 1024 * 1024;

export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Chunk size must be a multiple of 256 KiB.
export function normalizeChunkSize(chunkSize) {
  const n = Number(chunkSize);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_CHUNK;
  const floored = Math.floor(n / MIN_CHUNK) * MIN_CHUNK;
  return floored >= MIN_CHUNK ? floored : MIN_CHUNK;
}

function parseResumeOffset(headers, fallback) {
  if (!headers || typeof headers.get !== "function") return fallback;
  const range = headers.get("Range");
  if (!range) return fallback;
  const parts = String(range).split("-");
  const last = Number(parts[parts.length - 1]);
  return Number.isFinite(last) ? last + 1 : fallback;
}

async function initSession({ file, folderId, token, fetchFn, appProperties }) {
  const mimeType = file.type || "application/octet-stream";
  const headers = {
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": mimeType,
    "X-Upload-Content-Length": String(file.size),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchFn(UPLOAD_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: file.name,
      parents: folderId ? [folderId] : [],
      mimeType,
      appProperties: appProperties || {},
    }),
  });
  if (res.status === 401) return { status: "needAuth" };
  if (!res.ok) {
    return { status: "error", retryable: RETRYABLE_STATUSES.has(res.status), message: `init HTTP ${res.status}` };
  }
  const location = res.headers.get("Location");
  if (!location) return { status: "error", retryable: false, message: "missing Location header" };
  return { status: "ok", sessionUrl: location };
}

async function queryStatus(fetchFn, sessionUrl, total) {
  const res = await fetchFn(sessionUrl, {
    method: "PUT",
    headers: { "Content-Range": `bytes */${total}` },
  });
  if (res.ok) {
    const data = await res.json().catch(() => ({}));
    return { kind: "done", id: data.id };
  }
  if (res.status === 308) {
    const start = parseResumeOffset(res.headers, 0);
    return { kind: "resume", start: Math.min(Math.max(start, 0), total) };
  }
  if (res.status === 404) return { kind: "restart" };
  if (res.status === 401) return { kind: "auth" };
  return { kind: "failed", error: `status query HTTP ${res.status}` };
}

function isAbort(err) {
  return Boolean(err) && (err.name === "AbortError" || err.code === 20);
}

/**
 * Upload one file with the Drive resumable protocol.
 * Returns {status:"done", id} | {status:"needAuth", sessionUrl} | {status:"failed", error, sessionUrl}.
 * Pass the returned `sessionUrl` back in to resume after re-authentication or
 * a reload: the call then starts with a status query and resumes at the byte
 * the server reports. With `startSession` (async () => session URL) the session
 * comes from that function instead of the Drive init POST, and no token is needed.
 * `onSession(url)` runs once each time a session URL is obtained (first session
 * and every restart after a 404). Any network error (including an abort) makes
 * the next attempt run a status query first, instead of re-sending blindly.
 */
export async function uploadFile({
  file,
  folderId,
  token,
  fetchFn,
  startSession = null,
  sessionUrl = null,
  chunkSize = DEFAULT_CHUNK,
  onProgress = null,
  onSession = null,
  sleep = defaultSleep,
  appProperties = null,
}) {
  if (!file) return { status: "failed", error: "no file", sessionUrl: null };
  if (typeof fetchFn !== "function") return { status: "failed", error: "no fetchFn", sessionUrl: null };

  const total = file.size;
  const chunk = normalizeChunkSize(chunkSize);
  const progress = (loaded) => {
    if (typeof onProgress === "function") onProgress(loaded, total);
  };

  let session = sessionUrl;
  let restarts = 0;
  let start = 0;
  let failures = 0;
  let error = null;

  function announce() {
    if (typeof onSession === "function" && session) {
      try {
        onSession(session);
      } catch {
        /* a callback error must not break the upload */
      }
    }
  }

  async function beginSession() {
    if (typeof startSession === "function") {
      try {
        session = await startSession();
      } catch (err) {
        return { status: "failed", error: String((err && err.message) || err) };
      }
      if (!session) return { status: "failed", error: "startSession returned no URL" };
      announce();
      return { status: "ok" };
    }
    const init = await initSession({ file, folderId, token, fetchFn, appProperties });
    if (init.status === "needAuth") return init;
    if (init.status === "error") return { status: "failed", error: init.message, retryable: init.retryable };
    session = init.sessionUrl;
    announce();
    return { status: "ok" };
  }

  if (!session) {
    const init = await beginSession();
    if (init.status === "needAuth") return { status: "needAuth", sessionUrl: null };
    if (init.status === "failed") return { status: "failed", error: init.error, sessionUrl: null };
  } else {
    // A session URL handed in (resume after a reload): ask the server where it
    // stands before sending anything, so no byte is sent twice.
    for (let attempt = 1; ; ) {
      let q = null;
      try {
        q = await queryStatus(fetchFn, session, total);
      } catch {
        if (attempt >= 3) break; // start from 0; the first chunk PUT resyncs
        await sleep(1000 * 2 ** (attempt - 1));
        attempt += 1;
        continue;
      }
      if (q.kind === "done") {
        progress(total);
        return { status: "done", id: q.id };
      }
      if (q.kind === "auth") return { status: "needAuth", sessionUrl: session };
      if (q.kind === "resume") {
        start = q.start;
        break;
      }
      if (q.kind === "restart") {
        restarts += 1;
        const init = await beginSession();
        if (init.status === "needAuth") return { status: "needAuth", sessionUrl: session };
        if (init.status === "failed") return { status: "failed", error: init.error, sessionUrl: session };
        start = 0;
        break;
      }
      return { status: "failed", error: q.error || "upload failed", sessionUrl: session };
    }
  }

  // Zero-byte file: one PUT, `bytes */0`.
  if (total === 0) {
    let failuresZero = 0;
    for (;;) {
      let res = null;
      try {
        res = await fetchFn(session, {
          method: "PUT",
          headers: { "Content-Range": "bytes */0" },
          body: file.slice(0, 0),
        });
      } catch {
        res = null;
      }
      if (res) {
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          progress(0);
          return { status: "done", id: data.id };
        }
        if (res.status === 401) return { status: "needAuth", sessionUrl: session };
        if (!RETRYABLE_STATUSES.has(res.status)) return { status: "failed", error: `HTTP ${res.status}`, sessionUrl: session };
      }
      failuresZero += 1;
      if (failuresZero >= MAX_ATTEMPTS) return { status: "failed", error: "too many failures", sessionUrl: session };
      await sleep(1000 * 2 ** Math.min(failuresZero - 1, 5));
    }
  }

  // After a network error (or an abort) ask the server where it stands instead
  // of re-sending a chunk blindly. Returns {action: "retry"|"done"|"auth"|"restart"|"failed"}.
  async function resync() {
    const previous = start;
    let q = null;
    try {
      q = await queryStatus(fetchFn, session, total);
    } catch (err) {
      error = err;
    }
    if (!q) {
      failures += 1;
      if (failures >= MAX_ATTEMPTS) {
        return { action: "failed", error: String((error && error.message) || error) };
      }
      await sleep(1000 * 2 ** Math.min(failures - 1, 5));
      return { action: "retry" };
    }
    if (q.kind === "done") {
      progress(total);
      return { action: "done", id: q.id };
    }
    if (q.kind === "auth") return { action: "auth" };
    if (q.kind === "restart") return { action: "restart" };
    if (q.kind === "resume") {
      start = q.start;
      if (start > previous) failures = 0;
      return { action: "retry" };
    }
    return { action: "failed", error: q.error || "upload failed" };
  }

  async function restartSession() {
    if (restarts >= MAX_RESTARTS) return { action: "failed", error: "restart limit reached" };
    restarts += 1;
    const init = await beginSession();
    if (init.status === "needAuth") return { action: "auth" };
    if (init.status === "failed") return { action: "failed", error: init.error };
    start = 0;
    failures = 0;
    return { action: "retry" };
  }

  while (start < total) {
    const end = Math.min(start + chunk, total) - 1;
    let res = null;
    error = null;
    const chunkHeaders = { "Content-Range": `bytes ${start}-${end}/${total}` };
    if (token) chunkHeaders.Authorization = `Bearer ${token}`;
    try {
      res = await fetchFn(session, {
        method: "PUT",
        headers: chunkHeaders,
        body: file.slice(start, end + 1),
      });
    } catch (err) {
      error = err;
      res = null;
    }

    let action = null;
    if (res === null) {
      // An abort (page hidden, network back) is not a failure: resync at once.
      if (!isAbort(error)) {
        failures += 1;
        await sleep(1000 * 2 ** Math.min(failures - 1, 5));
      }
      action = await resync();
    } else if (res.status === 308) {
      const next = parseResumeOffset(res.headers, end + 1);
      if (next > start) failures = 0;
      start = Math.min(Math.max(next, start), total);
      progress(start); // the bar moves after every chunk, not only at the end
      continue;
    } else if (res.ok) {
      const data = await res.json().catch(() => ({}));
      progress(total);
      return { status: "done", id: data.id };
    } else if (res.status === 401) {
      return { status: "needAuth", sessionUrl: session };
    } else if (res.status === 404) {
      action = await restartSession();
    } else if (!RETRYABLE_STATUSES.has(res.status)) {
      return { status: "failed", error: `HTTP ${res.status}`, sessionUrl: session };
    } else {
      error = new Error(`HTTP ${res.status}`);
      failures += 1;
      await sleep(1000 * 2 ** Math.min(failures - 1, 5));
      if (failures >= MAX_ATTEMPTS) action = await resync();
      else continue;
    }

    if (action.action === "done") return { status: "done", id: action.id };
    if (action.action === "auth") return { status: "needAuth", sessionUrl: session };
    if (action.action === "failed") return { status: "failed", error: action.error, sessionUrl: session };
    // "retry": start, session and failures are already up to date
  }
  return { status: "failed", error: error ? String(error) : "loop ended", sessionUrl: session };
}
