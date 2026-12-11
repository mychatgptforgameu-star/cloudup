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
