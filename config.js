// config.js — public configuration.
// Create an OAuth 2.0 Web client in Google Cloud Console and paste its
// client ID here. The client ID is public by design; there is no secret.

export const CLIENT_ID = "16537462679-uos8p6bm3eomi4kf0g6kbg4mo6ed12so.apps.googleusercontent.com";

export const PLACEHOLDER_CLIENT_ID = "PASTE_CLIENT_ID";

export const SCOPE = "https://www.googleapis.com/auth/drive.file";

export const ROOT_FOLDER_NAME = "อัปจากมือถือ";

// 8 MiB: a multiple of 256 KiB, the Drive requirement.
export const CHUNK_SIZE = 8 * 1024 * 1024;
