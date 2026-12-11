// drive.js — Drive folder helpers, duplicate check and file key.
// Pure module: `fetch` is injected everywhere.

const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const APP_PROPERTY_KEY = "cu";

export const ROOT_FOLDER_NAME = "อัปจากมือถือ";

// Escape a value for a Drive `q` string: backslash first, then apostrophe.
export function escapeQuery(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function authHeaders(token) {
  return { Authorization: `Bearer ${token}` };
}

export function localDateKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function findFolder(token, name, fetchFn, parentId = null) {
  let q = `name='${escapeQuery(name)}' and mimeType='${FOLDER_MIME}' and trashed=false`;
  if (parentId) q = `'${escapeQuery(parentId)}' in parents and ${q}`;
  const url = `${FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`;
  const res = await fetchFn(url, { headers: authHeaders(token) });
  if (!res.ok) throw new Error(`folder search failed: HTTP ${res.status}`);
  const data = await res.json();
  const hit = (data.files || [])[0];
  return hit ? hit.id : null;
}

export async function createFolder(token, name, fetchFn, parentId = null) {
  const body = { name, mimeType: FOLDER_MIME };
  if (parentId) body.parents = [parentId];
  const res = await fetchFn(FILES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`folder create failed: HTTP ${res.status}`);
  const data = await res.json();
  if (!data.id) throw new Error("folder create returned no id");
  return data.id;
}

export async function ensureFolder(token, fetchFn, name = ROOT_FOLDER_NAME, parentId = null) {
  const found = await findFolder(token, name, fetchFn, parentId);
  if (found) return found;
  return createFolder(token, name, fetchFn, parentId);
}

// Root folder plus a YYYY-MM-DD subfolder inside it.
export async function ensureUploadFolder(token, fetchFn, date = new Date()) {
  const rootId = await ensureFolder(token, fetchFn, ROOT_FOLDER_NAME, null);
  const dayId = await ensureFolder(token, fetchFn, localDateKey(date), rootId);
  return { rootId, dayId };
}

// Stable identity for a picked file: SHA-1 hex of name|size|lastModified.
export async function fileKey(file) {
  const raw = `${file.name}|${file.size}|${file.lastModified}`;
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function appPropertiesFor(key) {
  return { [APP_PROPERTY_KEY]: key };
}

export async function alreadyUploaded(token, folderRootId, key, fetchFn) {
  let q = `appProperties has { key='${APP_PROPERTY_KEY}' and value='${escapeQuery(key)}' } and trashed=false`;
  if (folderRootId) q = `'${escapeQuery(folderRootId)}' in parents and ${q}`;
  const url = `${FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`;
  const res = await fetchFn(url, { headers: authHeaders(token) });
  if (!res.ok) throw new Error(`duplicate check failed: HTTP ${res.status}`);
  const data = await res.json();
  return (data.files || []).length > 0;
}
