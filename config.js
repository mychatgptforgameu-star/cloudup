// config.js — public configuration.
// Create an OAuth 2.0 Web client in Google Cloud Console and paste its
// client ID here. The client ID is public by design; there is no secret.

export const CLIENT_ID = "16537462679-uos8p6bm3eomi4kf0g6kbg4mo6ed12so.apps.googleusercontent.com";

export const PLACEHOLDER_CLIENT_ID = "PASTE_CLIENT_ID";

export const SCOPE = "https://www.googleapis.com/auth/drive.file";

export const ROOT_FOLDER_NAME = "อัปจากมือถือ";

// 16 MiB: a multiple of 256 KiB, the Drive requirement (same as the Android app).
export const CHUNK_SIZE = 16 * 1024 * 1024;

// Apps Script web-app URL of the upload server. Public by design.
export const UPLOAD_ENDPOINT = "https://script.google.com/macros/s/AKfycbwdekH3sETlCUT9m-wsWl6mf-uh-0MIQtxnEoZvF-h2qFTTBFjGmhVCFde6vML2HsGX/exec";

export const ENDPOINT_PLACEHOLDER = "PASTE_EXEC_URL";
