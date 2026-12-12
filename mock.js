// mock.js — offline stand-ins for the upload server and the Drive API.
// Only loaded when the page URL contains `mock=1`. Everything is in memory.
// It injects one 503 on the first chunk of the second file so retry logic
// can be exercised by a headless test.

const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const SESSION_KEY = "cloudup.mock.sessions";

// Open mock upload sessions are kept in localStorage, so a reload under
// `?mock=1` can carry on at the byte the session already received.
function loadSessions() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveSessions(sessions) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(Object.fromEntries(sessions)));
  } catch {
    /* storage may be blocked: stay in memory */
  }
}

// --- fixed fixtures for the browse screen (mock only) ---------------------
const FOLDER_MIME = "application/vnd.google-apps.folder";
const MOCK_TOKEN = "v1.9999999999999." + "0".repeat(64);
const MOCK_TICKET = "0123456789abcdef0123456789abcdef";
const THUMB_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const BROWSER_NODES = {
  root: ["folder-2026-12-12", "folder-2026-12-11"],
  "folder-2026-12-12": ["folder-untitled"],
  "folder-2026-12-11": [],
  "folder-untitled": ["file-img-0001", "file-vid-0002", "file-note"],
};
const BROWSER_META = {
  "folder-2026-12-12": { name: "2026-12-12", mimeType: FOLDER_MIME },
  "folder-2026-12-11": { name: "2026-12-11", mimeType: FOLDER_MIME },
  "folder-untitled": { name: "ไม่ระบุชื่อ", mimeType: FOLDER_MIME },
  "file-img-0001": { name: "IMG_0001.jpg", mimeType: "image/jpeg", size: 5242880, hasThumb: true },
  "file-vid-0002": { name: "VID_0002.mp4", mimeType: "video/mp4", size: 1073741824, hasThumb: true },
  "file-note": { name: "note.pdf", mimeType: "application/pdf", size: 20480, hasThumb: false },
};

function browseItem(id) {
  const meta = BROWSER_META[id];
  const folder = meta.mimeType === FOLDER_MIME;
  return {
    id,
    t: MOCK_TICKET,
    name: meta.name,
    kind: folder ? "folder" : "file",
    mimeType: meta.mimeType,
    size: folder ? null : meta.size,
    hasThumb: folder ? false : Boolean(meta.hasThumb),
  };
}

function listAnswer(body) {
  const folderId = body.folderId || "root";
  const ids = BROWSER_NODES[folderId];
  if (!ids) return { ok: false, error: "not_found" };
  return {
    ok: true,
    folderId: folderId === "root" ? null : folderId,
    items: ids.map(browseItem),
    nextPageToken: null,
  };
}

function browseAnswer(body) {
  if (body.action === "login") {
    const pass = String(body.password || "")
      .toLowerCase()
      .replace(/[\s-]+/g, "");
    if (pass !== "mockpass") return { ok: false, error: "bad_password" };
    // S1: the login answer carries the root listing, like the real server.
    return { ok: true, token: MOCK_TOKEN, expiresAt: 9999999999999, root: listAnswer({}) };
  }
  if (body.token !== MOCK_TOKEN) return { ok: false, error: "auth" };
  if (body.action === "list") {
    return listAnswer(body);
  }
  if (body.action === "thumbs") {
    const preview = body.size === 1200;
    if (body.size !== undefined && body.size !== 320 && !preview) {
      return { ok: false, error: "bad_request" };
    }
    if (preview && (body.files || []).length !== 1) return { ok: false, error: "bad_request" };
    const thumbs = {};
    for (const entry of body.files || []) {
      const meta = BROWSER_META[entry.id];
      thumbs[entry.id] = meta && meta.hasThumb ? THUMB_PNG : null;
    }
    return { ok: true, thumbs };
  }
  if (body.action === "link") {
    const meta = BROWSER_META[body.id];
    if (!meta) return { ok: false, error: "not_found" };
    return {
      ok: true,
      url: "https://drive.google.com/uc?id=" + body.id + "&export=download",
      name: meta.name,
      size: meta.size ?? null,
      expiresAt: null,
    };
  }
  return { ok: false, error: "bad_action" };
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function parseQ(url) {
  try {
    return new URL(url).searchParams.get("q") || "";
  } catch {
    return "";
  }
}

function readQuoted(q, prefix) {
  const m = new RegExp(`${prefix}'((?:\\\\.|[^'\\\\])*)'`).exec(q);
  return m ? m[1].replace(/\\\\/g, "\\").replace(/\\'/g, "'") : null;
}

export function createFetch() {
  const folders = new Map(); // id -> { name, parents }
  const files = []; // { id, name, appProperties, parents }
  const sessions = new Map(Object.entries(loadSessions())); // id -> { total, received, index, injected }
  let counter = 0;
  let sessionCount = 0;
  for (const session of sessions.values()) {
    sessionCount = Math.max(sessionCount, (Number(session.index) || 0) + 1);
  }
  const nextId = (prefix) => {
    let id;
    do {
      id = `${prefix}_${++counter}`;
    } while (sessions.has(id)); // a reload restarted the counter
    return id;
  };

  async function searchFolders(q) {
    const name = readQuoted(q, "name=");
    const parents = readQuoted(q, "in parents and name=") || readQuoted(q, "in parents");
    const hits = [];
    for (const [id, folder] of folders) {
      if (name !== null && folder.name !== name) continue;
      if (parents && !folder.parents.includes(parents)) continue;
      hits.push({ id, name: folder.name });
    }
    return hits;
  }

  function searchByAppProperty(q) {
    const value = readQuoted(q, "value=");
    const parents = readQuoted(q, "in parents and ");
    return files
      .filter((f) => (value === null || f.appProperties.cu === value) && (!parents || f.parents.includes(parents)))
      .map((f) => ({ id: f.id, name: f.name }));
  }

  async function handle(url, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const path = url.split("?")[0];

    // Upload server (Apps Script): hands out a session URL, no login involved.
    if (method === "POST" && url.startsWith("https://script.google.com/")) {
      const body = JSON.parse(options.body || "{}");
      if (body.action !== "start") return jsonResponse(browseAnswer(body));
      const id = nextId("session");
      sessions.set(id, {
        id,
        name: body.fileName || "file",
        appProperties: {},
        parents: [],
        total: Number(body.size || 0),
        received: 0,
        index: sessionCount++,
        injected: false,
      });
      saveSessions(sessions);
      return jsonResponse({ ok: true, uploadUrl: `https://mock.upload/session/${id}`, folder: "อัปจากมือถือ/mock/x" });
    }

    if (method === "POST" && url.startsWith("https://www.googleapis.com/upload/")) {
      const body = JSON.parse(options.body || "{}");
      const id = nextId("session");
      sessions.set(id, {
        id,
        name: body.name || "file",
        appProperties: body.appProperties || {},
        parents: body.parents || [],
        total: Number(options.headers["X-Upload-Content-Length"] || 0),
        received: 0,
        index: sessionCount++,
        injected: false,
      });
      saveSessions(sessions);
      return jsonResponse({}, 200, { Location: `https://mock.upload/session/${id}` });
    }

    if (method === "PUT" && url.startsWith("https://mock.upload/session/")) {
      const id = decodeURIComponent(url.split("?")[0].split("/").pop());
      const session = sessions.get(id);
      if (!session) return new Response("", { status: 404 });
      const range = options.headers["Content-Range"] || "";

      if (/^bytes \*\/\d+$/.test(range)) {
        if (session.received >= session.total) {
          return jsonResponse({ id: session.id || id, name: session.name });
        }
        if (session.received > 0) {
          return new Response("", { status: 308, headers: { Range: `bytes=0-${session.received - 1}` } });
        }
        return new Response("", { status: 308 });
      }

      if (session.index === 1 && range.startsWith("bytes 0-") && !session.injected) {
        session.injected = true;
        saveSessions(sessions);
        return new Response("", { status: 503 });
      }

      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      if (!match) return new Response("", { status: 400 });
      const end = Number(match[2]);
      session.received = Math.max(session.received, end + 1);
      saveSessions(sessions);

      if (session.received >= session.total) {
        const fileId = nextId("file");
        files.push({ id: fileId, name: session.name, appProperties: session.appProperties, parents: session.parents });
        sessions.delete(id);
        saveSessions(sessions);
        return jsonResponse({ id: fileId, name: session.name });
      }
      return new Response("", { status: 308, headers: { Range: `bytes=0-${session.received - 1}` } });
    }

    if (method === "GET" && path === FILES_URL) {
      const q = parseQ(url);
      let found;
      if (q.includes("appProperties")) found = searchByAppProperty(q);
      else found = await searchFolders(q);
      return jsonResponse({ files: found });
    }

    if (method === "POST" && path === FILES_URL) {
      const body = JSON.parse(options.body || "{}");
      const id = nextId("folder");
      folders.set(id, { name: body.name || "", parents: body.parents || [] });
      return jsonResponse({ id, name: body.name });
    }

    return new Response("", { status: 404 });
  }

  return async function mockFetch(url, options = {}) {
    // Small latency so progress states are visible.
    await new Promise((resolve) => setTimeout(resolve, 5));
    return handle(url, options);
  };
}
