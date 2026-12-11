# CloudUp — phone-to-Drive uploader

A static web app: a friend opens the link on their phone, signs in with Google, picks photos, videos or any files, and uploads them into **their own Google Drive** with progress, resume and retry. No server, no build step, no npm dependencies. Files land in a `อัปจากมือถือ/YYYY-MM-DD/` folder that the app creates.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page markup, all Thai UI |
| `style.css` | Mobile-first styles (readable at 360 px, 48 px buttons) |
| `config.js` | `CLIENT_ID`, scope, chunk size |
| `app.js` | Screens, file list, 2-file queue, re-auth resume, wake lock |
| `uploader.js` | Resumable-upload protocol (injected `fetch` + `sleep`) |
| `drive.js` | Folder find/create, SHA-1 file key, duplicate check |
| `mock.js` | Offline fake GIS + Drive API for `?mock=1` |
| `sw.js` | App-shell service worker (same-origin files only) |
| `manifest.webmanifest`, `icon.svg` | Installable PWA metadata |
| `privacy.html` | Privacy policy (Thai + English) |
| `tests/*.test.mjs` | Node tests for `uploader.js` and `drive.js` |

## Run tests

```
node --test tests/
```

## Mock mode

Open `index.html?mock=1` through any static server (e.g. `python -m http.server`) — no Google sign-in and no network are needed. The mock signs in instantly, fakes folders and resumable sessions, and injects one 503 on the first chunk of the second file to exercise retry. On completion the page sets `document.body.dataset.state = "done"` and shows `อัปโหลดเสร็จ N ไฟล์`, so headless tests can wait for it.

## Deploy to GitHub Pages

1. Push this folder to a repository.
2. Settings → Pages → deploy the branch root.
3. In Google Cloud Console add `https://<user>.github.io` (exact origin, no path) to the OAuth client's **Authorized JavaScript origins**, and add the Pages URL to the **Authorized redirect URIs** if the console asks.

## Where `CLIENT_ID` goes

`config.js`, replacing the placeholder:

```js
export const CLIENT_ID = "1234567890-abc.apps.googleusercontent.com";
```

The client ID is public by design; there is no secret. Until it is set, the page shows `ยังไม่ได้ตั้งค่า CLIENT_ID` instead of the sign-in button.

## OAuth setup checklist

1. Cloud Console → APIs & Services → enable **Google Drive API**.
2. OAuth consent screen: External, add the `https://www.googleapis.com/auth/drive.file` scope, then **Publish app** → "In production" (otherwise refresh tokens expire in 7 days and testers need to be added).
3. Credentials → Create credentials → OAuth client ID → **Web application**.
4. Authorized JavaScript origins: the exact Pages origin (`https://<user>.github.io`). Local testing: `http://localhost:8000`.
5. Paste the client ID into `config.js`, deploy.

## Notes

- The access token is kept in memory only, never in a URL or localStorage. Only the list of completed file keys is cached (`localStorage`, `cloudup.done`); Drive remains the source of truth.
- The `Range` response header may be unreadable under CORS; the uploader falls back to counting the chunk it just sent.
- Large files are never read whole: chunk bodies are `file.slice()` Blobs.
