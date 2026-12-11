// mock.js — offline stand-ins for the upload server and the Drive API.
// Only loaded when the page URL contains `mock=1`. Everything is in memory.
// It injects one 503 on the first chunk of the second file so retry logic
// can be exercised by a headless test.

const FILES_URL = "https://www.googleapis.com/drive/v3/files";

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
  const sessions = new Map(); // id -> { total, received, index, injected }
  let counter = 0;
  let sessionCount = 0;
  const nextId = (prefix) => `${prefix}_${++counter}`;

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
      const id = nextId("session");
      sessions.set(id, {
        name: body.fileName || "file",
        appProperties: {},
        parents: [],
        total: Number(body.size || 0),
        received: 0,
        index: sessionCount++,
        injected: false,
      });
      return jsonResponse({ ok: true, uploadUrl: `https://mock.upload/session/${id}`, folder: "อัปจากมือถือ/mock/x" });
    }

    if (method === "POST" && url.startsWith("https://www.googleapis.com/upload/")) {
      const body = JSON.parse(options.body || "{}");
      const id = nextId("session");
      sessions.set(id, {
        name: body.name || "file",
        appProperties: body.appProperties || {},
        parents: body.parents || [],
        total: Number(options.headers["X-Upload-Content-Length"] || 0),
        received: 0,
        index: sessionCount++,
        injected: false,
      });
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
        return new Response("", { status: 503 });
      }

      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      if (!match) return new Response("", { status: 400 });
      const end = Number(match[2]);
      session.received = Math.max(session.received, end + 1);

      if (session.received >= session.total) {
        const fileId = nextId("file");
        files.push({ id: fileId, name: session.name, appProperties: session.appProperties, parents: session.parents });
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
