// planner/media.js — IndexedDB blob store with a permanent in-memory fallback.
// Records are { id, type, blob } in object store "blobs" keyed by id ("m_" + uid()).
// Nothing here throws for storage reasons: any IndexedDB trouble switches the store to a Map.
import { uid } from "./util.js";

export const MEDIA_DB = "cloudup.media";
export const MEDIA_STORE = "blobs";

const KEY_RE = /^m_[A-Za-z0-9_-]{1,64}$/;

function isBlob(v) {
  return typeof Blob === "function" && v instanceof Blob;
}

export function createMediaStore(idb = globalThis.indexedDB) {
  const memory = new Map();
  let mode = "idb"; // "idb" until the first failure, then "memory" for good
  let dbPromise = null;
  let conn = null;

  function fallBack() {
    mode = "memory";
    dbPromise = null;
    conn = null;
  }

  // Resolves the open connection, or null once the store is in memory mode.
  function ensure() {
    if (mode === "memory") return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = Promise.resolve()
        .then(() => {
          if (!idb || typeof idb.open !== "function") throw new Error("no-idb");
          return openDb(idb);
        })
        .then((db) => {
          conn = db;
          return db;
        })
        .catch(() => {
          fallBack();
          return null;
        });
    }
    return dbPromise;
  }

  function openDb(idbApi) {
    return new Promise((resolve, reject) => {
      let req;
      try {
        req = idbApi.open(MEDIA_DB, 1);
      } catch (err) {
        reject(err);
        return;
      }
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE, { keyPath: "id" });
        } catch (_err) {
          /* transaction time will fail and trigger the fallback */
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("idb-open"));
      req.onblocked = () => reject(new Error("idb-blocked"));
    });
  }

  function tx(mode2, fn) {
    return new Promise((resolve, reject) => {
      let transaction;
      try {
        transaction = conn.transaction(MEDIA_STORE, mode2);
      } catch (err) {
        reject(err);
        return;
      }
      let result;
      try {
        const req = fn(transaction.objectStore(MEDIA_STORE));
        if (req) req.onsuccess = () => { result = req.result; };
      } catch (err) {
        reject(err);
        return;
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("idb-tx"));
      transaction.onabort = () => reject(transaction.error || new Error("idb-abort"));
    });
  }

  // Writes a record under a given id on whichever backend is active.
  async function write(id, blob) {
    const db = await ensure();
    if (!db) {
      memory.set(id, blob);
      return;
    }
    try {
      await tx("readwrite", (s) => s.put({ id, type: blob.type || "", blob }));
    } catch (_err) {
      fallBack();
      memory.set(id, blob);
    }
  }

  async function read(id) {
    const db = await ensure();
    if (!db) return memory.get(id) || null;
    try {
      const rec = await tx("readonly", (s) => s.get(id));
      return (rec && rec.blob) || null;
    } catch (_err) {
      fallBack();
      return memory.get(id) || null;
    }
  }

  return {
    get persistent() {
      return mode === "idb" && conn !== null;
    },
    async put(blob) {
      if (!isBlob(blob)) throw new Error("not-blob");
      const id = "m_" + uid();
      await write(id, blob);
      return id;
    },
    async get(id) {
      return read(id);
    },
    async remove(id) {
      if (mode === "memory") {
        memory.delete(id);
        return;
      }
      const db = await ensure();
      if (!db) {
        memory.delete(id);
        return;
      }
      try {
        await tx("readwrite", (s) => s.delete(id));
      } catch (_err) {
        fallBack();
        memory.delete(id);
      }
    },
    async keys() {
      if (mode === "memory") return [...memory.keys()];
      const db = await ensure();
      if (!db) return [...memory.keys()];
      try {
        const all = await tx("readonly", (s) => s.getAllKeys());
        return Array.isArray(all) ? all.map(String) : [];
      } catch (_err) {
        fallBack();
        return [...memory.keys()];
      }
    },
    async clear() {
      if (mode === "memory") {
        memory.clear();
        return;
      }
      const db = await ensure();
      if (!db) {
        memory.clear();
        return;
      }
      try {
        await tx("readwrite", (s) => s.clear());
      } catch (_err) {
        fallBack();
        memory.clear();
      }
    },
    async exportMany(ids) {
      const out = {};
      for (const id of ids || []) {
        if (typeof id !== "string") continue;
        const blob = await read(id);
        if (!blob) continue;
        out[id] = { type: blob.type || "application/octet-stream", data: await blobToBase64(blob) };
      }
      return out;
    },
    async importMany(map) {
      let count = 0;
      for (const [id, item] of Object.entries(map || {})) {
        if (!KEY_RE.test(id)) continue;
        if (!item || typeof item.data !== "string" || typeof item.type !== "string") continue;
        try {
          await write(id, base64ToBlob(item.data, item.type));
          count += 1;
        } catch (_err) {
          /* skip an unreadable entry */
        }
      }
      return count;
    },
  };
}

export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

export function base64ToBlob(b64, type) {
  const text = atob(String(b64 || ""));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type: type || "" });
}

// Browser only: decode, shrink the longest side to maxSide and re-encode as JPEG.
// An undecodable image comes back as the original file when it is not huge.
export async function compressImage(file, { maxSide = 1600, quality = 0.82 } = {}) {
  try {
    const bitmap = await decodeImage(file);
    const width = bitmap.width || bitmap.naturalWidth || 0;
    const height = bitmap.height || bitmap.naturalHeight || 0;
    if (!width || !height) throw new Error("no-size");
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no-context");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const out = await canvasToBlob(canvas, "image/jpeg", quality);
    if (!out) throw new Error("no-blob");
    return out;
  } catch (_err) {
    if (file && typeof file.size === "number" && file.size <= 8 * 1024 * 1024) return file;
    throw new Error("image-too-big");
  }
}

function decodeImage(file) {
  if (typeof globalThis.createImageBitmap === "function") return globalThis.createImageBitmap(file);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob || null), type, quality);
  });
}
