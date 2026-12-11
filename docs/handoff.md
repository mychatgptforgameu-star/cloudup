# Handoff
Updated: 2026-12-12 04:05

## Status
- Owner 2026-12-11: web link friends open on their phone to upload photos/files to the cloud, "ให้ใช้งานได้จริง ผ่านลิ้งค์ที่ส่งให้".
- Built (Kimi, Main-verified): static PWA, Thai UI, Google sign-in (GIS token model, scope `drive.file`), uploads to the USER's own Drive folder `อัปจากมือถือ/YYYY-MM-DD`, 8 MiB resumable chunks, retry/backoff, resume, duplicate skip via `appProperties.cu` (SHA-1 of name|size|lastModified), 2 files at a time, wake lock.
- Tests `node --test tests/` 26/26. Headless Playwright on `index.html?mock=1` (390 px): 3 files incl. 20 MiB and 0 B done, injected 503 retried, duplicate skipped, no console errors, no horizontal scroll; placeholder CLIENT_ID shows the Thai "not configured" notice.
- Main fixes after Kimi: `app.js:278` duplicate check searched only the root folder (files live in date subfolders) -> search all app files; `style.css` tail `[hidden]{display:none !important}` (re-auth button showed); `sw.js` network-first, cache `cloudup-v2`.

- 12-12 00:05 DONE: auto sign-in on link open (owner: "กดลิ้งค์แล้วเข้าใช้งานได้ทันที"): `auth-redirect.js` (OAuth implicit redirect, token in sessionStorage, state check, `cloudup.autoTried` loop guard), boot `app.js:445-500`; GIS popup kept only for mid-upload re-auth (`app.js:521-539`). Owner added redirect URI `https://mychatgptforgameu-star.github.io/cloudup/` (curl: no mismatch). Commit 82e6007 live; tests 45/45; headless Chrome e2e `C:\Users\U\kimi-work\cloudup-e2e\e2e.cjs` (channel chrome; Playwright MCP was busy): redirect to Google OK, fake token return -> upload screen, reload stays in, error -> button + Thai message, mock OK, 0 page errors.
- 12-12 03:40 DONE: owner's phone showed the sign-in button inside LINE's in-app browser (Google blocks OAuth in WebViews). `inAppBrowser`/`lineExternalUrl` in `auth-redirect.js`; boot guard in `app.js` before the hash parse: LINE -> reload with `?openExternalBrowser=1` (LINE opens Chrome), Facebook/Messenger/Instagram/TikTok -> Thai notice + `#copy-link-btn`. Commit d8a1ed4 live, tests 58/58, headless UA test `C:\Users\U\kimi-work\cloudup-e2e\inapp.cjs` PASS. Not yet tested in real LINE.

## ACTIVE 12-12 04:05: owner picked "ทาง ก" = NO LOGIN, all files go to the OWNER's Drive
- Design (Main): Apps Script web app (executeAs USER_DEPLOYING, access ANYONE_ANONYMOUS) returns a Drive resumable session URL (created with Origin header https://mychatgptforgameu-star.github.io); browser PUTs chunks to it, no token. Folders `อัปจากมือถือ/<yyyy-MM-dd>/<sender>`; optional sender name field.
- Kimi lanes running: receiver `C:\Users\U\kimi-work\cloudup-gas\` (Code.js, appsscript.json, tests, brief .kimi\BRIEF.md); page `C:\Users\U\kimi-work\cloudup-nologin\` (orig `-orig`, brief .kimi\BRIEF.md; config.js UPLOAD_ENDPOINT placeholder PASTE_EXEC_URL, new server.js).
- clasp 3.4.1 installed (npm -g). Owner steps: enable Apps Script API at https://script.google.com/home/usersettings, `clasp login` in browser, authorize the deployed script once.
- Then Main: clasp create --type webapp, push -f, deploy; set UPLOAD_ENDPOINT; delete auth-redirect.js + its test; tests; headless mock check; live test; push; tell owner.

## Key files
- `config.js` CLIENT_ID placeholder `PASTE_CLIENT_ID`; `uploader.js` upload logic; `drive.js` folders + dup check; `app.js` UI/queue; `mock.js` fake GIS + Drive (`?mock=1`); `privacy.html` for the OAuth consent screen.
- Kimi work copy `C:\Users\U\kimi-work\cloudup\` (original `...\cloudup-orig-20261211\`).

## Next steps
1. DONE 12-11 20:35: owner "ได้จ๊ะ สร้างเลย"; public repo github.com/mychatgptforgameu-star/cloudup (commit author = GitHub noreply email), Pages live `https://mychatgptforgameu-star.github.io/cloudup/` (200). Owner made the OAuth client; `config.js:5` CLIENT_ID set, pushed 5096f34, Pages built; Google accepts the client from the github.io origin (curl: sign-in page, bogus id -> invalid_client). Publish-app was grey (Branding needs home + privacy URLs + authorized domain); unknown if owner published, else friends must be Test users.
2. Owner in person: Google Cloud Console -> new project, OAuth consent screen (External, app name, support email, privacy URL `.../cloudup/privacy.html`, scope drive.file, publish In production), Web OAuth client with Authorized JavaScript origin `https://mychatgptforgameu-star.github.io`. Main opens the page and pastes the client ID into `config.js`, pushes, verifies.
3. Real-phone test by the owner (real Google sign-in and Drive not tested yet).

## Open problems
- Browser limits: user picks files by hand; screen must stay on; no background upload.
