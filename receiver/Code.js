/**
 * CloudUp receiver — Google Apps Script web app.
 *
 * Hands the browser a Drive resumable-upload URL; the browser PUTs the bytes
 * straight to Google Drive. Files land in the deploying owner's Drive:
 * ROOT_FOLDER_NAME / <yyyy-MM-dd> / <sender>.
 *
 * DriveApp.getRootFolder() is referenced in doPost()/ensureFolder() so that the
 * https://www.googleapis.com/auth/drive scope is granted on deploy.
 *
 * Interface (all responses are JSON):
 *   GET                        -> {"ok":true,"app":"cloudup"}
 *   POST {"action":"start", "fileName":..., "mimeType":..., "size":..., "sender":...}
 *     -> {"ok":true,"uploadUrl":"<location>","folder":"<root>/<date>/<sender>"}
 *     -> {"ok":false,"error":"bad_action"|"bad_json"|"bad_size"|"drive_<status>"|"server"}
 */

const ROOT_FOLDER_NAME = "อัปจากมือถือ";
const ALLOWED_ORIGIN = "https://mychatgptforgameu-star.github.io";
const MAX_SIZE = 5 * 1024 * 1024 * 1024;
const DEFAULT_SENDER = "ไม่ระบุชื่อ";
const TZ = "Asia/Bangkok";

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return jsonOut({ ok: true, app: "cloudup" });
}

function doPost(e) {
  try {
    let body = null;
    if (e && e.postData && typeof e.postData.contents === "string") {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (err) {
        body = null;
      }
    }
    if (!body || typeof body !== "object") {
      return jsonOut({ ok: false, error: "bad_json" });
    }
    if (body.action !== "start") {
      return jsonOut({ ok: false, error: "bad_action" });
    }

    const size = body.size;
    if (typeof size !== "number" || !Number.isInteger(size) || size < 0 || size > MAX_SIZE) {
      return jsonOut({ ok: false, error: "bad_size" });
    }

    const fileName = cleanName(body.fileName, 200) || "file";
    const sender = cleanName(body.sender, 40) || DEFAULT_SENDER;
    const mimeType = typeof body.mimeType === "string" && body.mimeType.trim()
      ? body.mimeType.trim()
      : "application/octet-stream";

    const root = ensureFolder(DriveApp.getRootFolder(), ROOT_FOLDER_NAME);
    const dateName = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
    const dateFolder = ensureFolder(root, dateName);
    const senderFolder = ensureFolder(dateFolder, sender);

    const res = UrlFetchApp.fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size",
      {
        method: "post",
        contentType: "application/json; charset=UTF-8",
        headers: {
          Authorization: "Bearer " + ScriptApp.getOAuthToken(),
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(size),
          Origin: ALLOWED_ORIGIN
        },
        payload: JSON.stringify({ name: fileName, parents: [senderFolder.getId()] }),
        muteHttpExceptions: true
      }
    );

    const status = res.getResponseCode();
    if (status !== 200) {
      return jsonOut({ ok: false, error: "drive_" + status });
    }
    const headers = res.getHeaders() || {};
    const location = headers.Location || headers.location;
    if (!location) {
      return jsonOut({ ok: false, error: "drive_" + status });
    }

    return jsonOut({
      ok: true,
      uploadUrl: location,
      folder: ROOT_FOLDER_NAME + "/" + dateName + "/" + sender
    });
  } catch (err) {
    console.error(err);
    return jsonOut({ ok: false, error: "server" });
  }
}

/**
 * Find-or-create the child folder `name` of `parent`, serialized by the script
 * lock so parallel requests do not make duplicates. The lock is always released.
 */
function ensureFolder(parent, name) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const it = parent.getFoldersByName(name);
    if (it.hasNext()) {
      return it.next();
    }
    return parent.createFolder(name);
  } finally {
    lock.releaseLock();
  }
}

/**
 * String(s) without control chars or / \ : * ? " < > |, trimmed, spaces
 * collapsed, cut to `max` chars. Empty result -> null.
 */
function cleanName(s, max) {
  if (s === null || s === undefined) {
    return null;
  }
  let out = String(s)
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\/\\:*?"<>|]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return out || null;
}
