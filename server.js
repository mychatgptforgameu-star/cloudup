// server.js — ask the upload server (Apps Script) for a Drive session URL.
// Pure module: `fetchFn` is injected. The browser then PUTs the bytes to the
// returned session URL directly; no token is involved.

/**
 * Start one upload session.
 * Resolves with the resumable session URL.
 * Throws Error("start:<error>"), Error("start:http_<status>") or
 * Error("start:bad_response").
 */
export async function startUpload({ endpoint, fetchFn, fileName, mimeType, size, sender }) {
  // text/plain avoids a CORS preflight against Apps Script.
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "start", fileName, mimeType, size, sender }),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`start:http_${res.status}`);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error("start:bad_response");
  }
  if (!data || typeof data !== "object") throw new Error("start:bad_response");
  if (data.ok === false) throw new Error(`start:${data.error || "unknown"}`);
  if (data.ok !== true || typeof data.uploadUrl !== "string" || !data.uploadUrl) {
    throw new Error("start:bad_response");
  }
  return data.uploadUrl;
}

/**
 * Start one backup session (receiver action "backupStart").
 * Resolves with the resumable session URL.
 * Throws Error("backup:<error>"), Error("backup:http_<status>") or
 * Error("backup:bad_response").
 */
export async function startBackup({ endpoint, fetchFn, device, deviceName, size }) {
  // text/plain avoids a CORS preflight against Apps Script.
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "backupStart", device, deviceName, size }),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`backup:http_${res.status}`);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error("backup:bad_response");
  }
  if (!data || typeof data !== "object") throw new Error("backup:bad_response");
  if (data.ok === false) throw new Error(`backup:${data.error || "unknown"}`);
  if (data.ok !== true || typeof data.uploadUrl !== "string" || !data.uploadUrl) {
    throw new Error("backup:bad_response");
  }
  return data.uploadUrl;
}

// Shared POST for the browsing calls: same transport and failure style as
// startUpload, but the server's JSON object is returned as is (an
// {ok:false,error} answer is a normal result, not a throw).
async function post({ endpoint, fetchFn, body, tag }) {
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(body),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`${tag}:http_${res.status}`);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`${tag}:bad_response`);
  }
  if (!data || typeof data !== "object") throw new Error(`${tag}:bad_response`);
  return data;
}

/** Log in. Resolves to `{ok:true, token, expiresAt}` or `{ok:false, error}`. */
export async function login({ endpoint, fetchFn, password }) {
  return post({ endpoint, fetchFn, body: { action: "login", password }, tag: "login" });
}

/**
 * List one folder page. `folder` is null (root) or `{id, t}`; `pageToken` is
 * null/undefined for the first page. The keys are left out when not given.
 */
export async function listFolder({ endpoint, fetchFn, token, folder, pageToken }) {
  const body = { action: "list", token };
  if (folder) {
    body.folderId = folder.id;
    body.t = folder.t;
  }
  if (pageToken) body.pageToken = pageToken;
  return post({ endpoint, fetchFn, body, tag: "list" });
}

/**
 * Fetch up to 20 thumbnails. `files` is 1..20 items of `{id, t}`.
 * `size` is optional: 320 (list, default) or 1200 (single-file preview).
 */
export async function fetchThumbs({ endpoint, fetchFn, token, files, size }) {
  const picked = files.map(({ id, t }) => ({ id, t }));
  const body = { action: "thumbs", token, files: picked };
  if (size !== undefined) body.size = size;
  return post({ endpoint, fetchFn, body, tag: "thumbs" });
}

/** Ask for a temporary download link for one file. `file` is `{id, t}`. */
export async function getLink({ endpoint, fetchFn, token, file }) {
  return post({ endpoint, fetchFn, body: { action: "link", token, id: file.id, t: file.t }, tag: "link" });
}

/** Move one file to the Drive trash (recoverable). `file` is `{id, t}`. */
export async function trashFile({ endpoint, fetchFn, token, file }) {
  return post({ endpoint, fetchFn, body: { action: "trash", token, id: file.id, t: file.t }, tag: "trash" });
}

/** Search file names across the upload tree. `q` is the raw query string. */
export async function searchFiles({ endpoint, fetchFn, token, q }) {
  return post({ endpoint, fetchFn, body: { action: "search", token, q }, tag: "search" });
}

/** Rename 1..60 files. `items` is `[{id, t, name}]`; only those keys are sent. */
export async function renameFiles({ endpoint, fetchFn, token, items }) {
  const picked = items.map(({ id, t, name }) => ({ id, t, name }));
  return post({ endpoint, fetchFn, body: { action: "rename", token, items: picked }, tag: "rename" });
}
