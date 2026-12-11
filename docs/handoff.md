# Handoff
Updated: 2026-12-11 19:15

## Status
- Owner 2026-12-11: web link friends open on their phone to upload photos/files to the cloud, "ให้ใช้งานได้จริง ผ่านลิ้งค์ที่ส่งให้".
- Built (Kimi, Main-verified): static PWA, Thai UI, Google sign-in (GIS token model, scope `drive.file`), uploads to the USER's own Drive folder `อัปจากมือถือ/YYYY-MM-DD`, 8 MiB resumable chunks, retry/backoff, resume, duplicate skip via `appProperties.cu` (SHA-1 of name|size|lastModified), 2 files at a time, wake lock.
- Tests `node --test tests/` 26/26. Headless Playwright on `index.html?mock=1` (390 px): 3 files incl. 20 MiB and 0 B done, injected 503 retried, duplicate skipped, no console errors, no horizontal scroll; placeholder CLIENT_ID shows the Thai "not configured" notice.
- Main fixes after Kimi: `app.js:278` duplicate check searched only the root folder (files live in date subfolders) -> search all app files; `style.css` tail `[hidden]{display:none !important}` (re-auth button showed); `sw.js` network-first, cache `cloudup-v2`.

## Key files
- `config.js` CLIENT_ID placeholder `PASTE_CLIENT_ID`; `uploader.js` upload logic; `drive.js` folders + dup check; `app.js` UI/queue; `mock.js` fake GIS + Drive (`?mock=1`); `privacy.html` for the OAuth consent screen.
- Kimi work copy `C:\Users\U\kimi-work\cloudup\` (original `...\cloudup-orig-20261211\`).

## Next steps
1. WAITING OWNER: approve public GitHub repo `cloudup` + Pages (`https://mychatgptforgameu-star.github.io/cloudup/`).
2. Owner in person: Google Cloud Console -> new project, OAuth consent screen (External, app name, support email, privacy URL `.../cloudup/privacy.html`, scope drive.file, publish In production), Web OAuth client with Authorized JavaScript origin `https://mychatgptforgameu-star.github.io`. Main opens the page and pastes the client ID into `config.js`, pushes, verifies.
3. Real-phone test by the owner (real Google sign-in and Drive not tested yet).

## Open problems
- Browser limits: user picks files by hand; screen must stay on; no background upload.
