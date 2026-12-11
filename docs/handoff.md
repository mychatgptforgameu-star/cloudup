# Handoff
Updated: 2026-12-12 04:45

## Status
- Owner 2026-12-11: web link friends open on their phone to upload photos/files to the cloud, "ให้ใช้งานได้จริง ผ่านลิ้งค์ที่ส่งให้".
- Built (Kimi, Main-verified): static PWA, Thai UI, Google sign-in (GIS token model, scope `drive.file`), uploads to the USER's own Drive folder `อัปจากมือถือ/YYYY-MM-DD`, 8 MiB resumable chunks, retry/backoff, resume, duplicate skip via `appProperties.cu` (SHA-1 of name|size|lastModified), 2 files at a time, wake lock.
- Tests `node --test tests/` 26/26. Headless Playwright on `index.html?mock=1` (390 px): 3 files incl. 20 MiB and 0 B done, injected 503 retried, duplicate skipped, no console errors, no horizontal scroll; placeholder CLIENT_ID shows the Thai "not configured" notice.
- Main fixes after Kimi: `app.js:278` duplicate check searched only the root folder (files live in date subfolders) -> search all app files; `style.css` tail `[hidden]{display:none !important}` (re-auth button showed); `sw.js` network-first, cache `cloudup-v2`.

- 12-12 00:05 DONE: auto sign-in on link open (owner: "กดลิ้งค์แล้วเข้าใช้งานได้ทันที"): `auth-redirect.js` (OAuth implicit redirect, token in sessionStorage, state check, `cloudup.autoTried` loop guard), boot `app.js:445-500`; GIS popup kept only for mid-upload re-auth (`app.js:521-539`). Owner added redirect URI `https://mychatgptforgameu-star.github.io/cloudup/` (curl: no mismatch). Commit 82e6007 live; tests 45/45; headless Chrome e2e `C:\Users\U\kimi-work\cloudup-e2e\e2e.cjs` (channel chrome; Playwright MCP was busy): redirect to Google OK, fake token return -> upload screen, reload stays in, error -> button + Thai message, mock OK, 0 page errors.
- 12-12 03:40 DONE: owner's phone showed the sign-in button inside LINE's in-app browser (Google blocks OAuth in WebViews). `inAppBrowser`/`lineExternalUrl` in `auth-redirect.js`; boot guard in `app.js` before the hash parse: LINE -> reload with `?openExternalBrowser=1` (LINE opens Chrome), Facebook/Messenger/Instagram/TikTok -> Thai notice + `#copy-link-btn`. Commit d8a1ed4 live, tests 58/58, headless UA test `C:\Users\U\kimi-work\cloudup-e2e\inapp.cjs` PASS. Not yet tested in real LINE.

## DONE 12-12 04:30: NO LOGIN (owner picked "ทาง ก": all files go to the OWNER's Drive)
- Receiver: Apps Script `receiver/Code.js` (scriptId in `receiver/.clasp.json`), web app deployment AKfycbwdekH3...vML2HsGX @1, exec URL in `config.js` UPLOAD_ENDPOINT; executeAs owner, access anyone. Returns a Drive resumable URL (Origin header -> CORS OK); folders `อัปจากมือถือ/<yyyy-MM-dd>/<sender>`.
- Page: `server.js` startUpload, `uploader.js` startSession option, `app.js` no sign-in, sender name field (`cloudup.sender`). auth-redirect.js removed (in-app guard gone too). OAuth client in Cloud Console is now unused.
- Checks: tests 37/37 + receiver 24/24; live headless: page opens straight to upload, real 10 MB upload done. Commit 181fe2f live.
- Redeploy receiver: PowerShell in `receiver\`: `clasp push -f` then `clasp update-deployment <id>` (bash cwd case breaks clasp: "Content directory is a symlink").
- Test files left in owner's Drive: `อัปจากมือถือ/2026-12-12/ทดสอบระบบ/` (cloudup-test.txt, cloudup-live-test.jpg 10 MB); owner may delete.
- Risk: anyone with the link can upload into the owner's Drive (no key); MAX_SIZE 5 GB per file.

## ACTIVE 12-12 04:45: native Android app (owner: web upload "ช้ามาก", wants own app "ดูเท่"; picked option ก = Android APK sideload, free; name stays "อัปขึ้นคลาวด์")
- Plan (Main): Expo SDK 58 / RN 0.88 (same toolchain as VELORA, local APK builds proven: petfit/builds/AngS-*.apk), new project `07-apps/cloudup/mobile/`. Reuses the Apps Script receiver (config.js UPLOAD_ENDPOINT): POST start -> Drive session URL -> PUT whole file (background upload task), sender name, multi-pick photos/videos, progress notification, Thai UI, own icon.
- Pieces: P1 scaffold + upload core + tests (Kimi); P2 screen + icon (Kimi); P3 APK build (Main, heavy-slot gate). Owner said speed issue unmeasured; told owner the network may be the limit.
- Android SDK at %LOCALAPPDATA%\Android\Sdk (platforms 36/37), JDK 17.

## Key files
- `config.js` CLIENT_ID placeholder `PASTE_CLIENT_ID`; `uploader.js` upload logic; `drive.js` folders + dup check; `app.js` UI/queue; `mock.js` fake GIS + Drive (`?mock=1`); `privacy.html` for the OAuth consent screen.
- Kimi work copy `C:\Users\U\kimi-work\cloudup\` (original `...\cloudup-orig-20261211\`).

## Next steps
1. DONE 12-11 20:35: owner "ได้จ๊ะ สร้างเลย"; public repo github.com/mychatgptforgameu-star/cloudup (commit author = GitHub noreply email), Pages live `https://mychatgptforgameu-star.github.io/cloudup/` (200). Owner made the OAuth client; `config.js:5` CLIENT_ID set, pushed 5096f34, Pages built; Google accepts the client from the github.io origin (curl: sign-in page, bogus id -> invalid_client). Publish-app was grey (Branding needs home + privacy URLs + authorized domain); unknown if owner published, else friends must be Test users.
2. Owner in person: Google Cloud Console -> new project, OAuth consent screen (External, app name, support email, privacy URL `.../cloudup/privacy.html`, scope drive.file, publish In production), Web OAuth client with Authorized JavaScript origin `https://mychatgptforgameu-star.github.io`. Main opens the page and pastes the client ID into `config.js`, pushes, verifies.
3. Real-phone test by the owner (real Google sign-in and Drive not tested yet).

## Open problems
- Browser limits: user picks files by hand; screen must stay on; no background upload.
