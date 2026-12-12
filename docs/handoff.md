# Handoff
Updated: 2026-12-12 14:30

## Status
- Two clients, one server. Server: Apps Script `receiver/Code.js` (deployment AKfycbwdekH3...vML2HsGX, exec URL in `config.js` UPLOAD_ENDPOINT and `android/app/build.gradle.kts` buildConfigField): POST start -> Drive resumable URL; files land in the OWNER's Drive `อัปจากมือถือ/<yyyy-MM-dd>/<sender>`. No login. Redeploy: PowerShell in `receiver\`: `clasp push -f`, `clasp update-deployment <id>` (bash cwd case breaks clasp).
- Web (live https://mychatgptforgameu-star.github.io/cloudup/, commit 181fe2f): no-login PWA; owner found it "ช้ามาก" on the phone.
- DONE 12-12 05:50: native Android app `android/` (owner picked APK sideload, name "อัปขึ้นคลาวด์"; owner 05:00 "ตัดสินใจแทนเราทั้งหมด"). Kotlin + Compose M3 + WorkManager foreground (dataSync) + OkHttp; package `th.cloudup.app` 1.0, minSdk 26/target 36, AGP 9.2.1, Gradle 9.4.1. Release APK 1.8 MB debug-signed: `builds/CloudUp-1.0.apk` (gitignored), sha256 10d1f50b...3893.
- Features: multi-pick photos/videos (`PickMultipleVisualMedia` 100), any files (SAF), share target (SEND/SEND_MULTIPLE), sender name, queue persisted `filesDir/queue.json`, 3 parallel uploads, 16 MiB chunks, progress per ~1 MiB, retry/resume, auto requeue + `Result.retry()` when offline/stopped, start-call retry x3 on HTML/5xx.
- Checks: JVM tests 29/29 (`android/app/src/test/.../UploadCoreTest.kt`); emulator AVD angs36 (hidden) e2e vs live server: 5 MB + 40 MB + 30 MB uploads OK, md5 of 30 MB file identical in Drive, upload finished with screen off, notification "กำลังส่ง n/m" -> "ส่งเสร็จ", ungranted URI -> FAILED "no_access" (not an empty upload). Endomid: dark + light screens no clipping/contrast issues.
- Main fixes over Kimi (backup of Kimi's src `C:\Users\U\kimi-work\cloudup-android-orig\src`): offline marked FAILED instead of retry; notification progress overflow > 2 GB; store load race; 308 stall loop; 16 MiB progress steps; unreadable share -> 0-byte upload (`Enqueuer.kt` countBytes -1); start retry (`core/UploadJob.kt` startWithRetry).

## Key files
- `android/app/src/main/java/th/cloudup/app/core/{StartClient,DriveUploader,UploadJob}.kt` protocol; `UploadWorker.kt` queue worker; `UploadStore.kt`; `Enqueuer.kt`; `CloudupScreen.kt` UI; `Notifications.kt`.
- Build: `android/build.ps1` (cpu-gate + heavy slot, hidden, BelowNormal): `-Tasks "testDebugUnitTest assembleRelease"`; APK at `android/app/build/outputs/apk/release/app-release.apk`. Work copy `C:\Users\U\kimi-work\cloudup-android\` (has `.kimi/e2e`, `.kimi/shots`).
- Web: `app.js`, `server.js`, `uploader.js`, `config.js`; tests `node --test tests/` 37/37, receiver 24/24.

## Test leftovers in owner's Drive (`อัปจากมือถือ/2026-12-12/`)
- `ทดสอบระบบ/` (2 web tests), `apptest/` (2 empty `file-0` from the pre-fix run), `apptest2/`, `apptest2 to/` (app tests). `ไม่ระบุชื่อ/Screenshot_...` is the owner's own phone test. Owner may delete; never delete without asking.

## Next steps
0. IN PROGRESS 14:50 (owner: "ทำเสร้จแล้วทักมานะ" = message when done): password-gated view/download-back. Fable sheet `C:\Users\U\kimi-work\cloudup-browse\.kimi\SHEET.md` (D decisions, C contract, For Main M1-M10) split into A1/A2/B1/B2.md (lint PASS except B12 Thai UI literals, accepted). Running: Kimi A1 (receiver login/token/tickets/list, `C:\Users\U\kimi-work\cloudup-browse-a`, target receiver tests 49) and Kimi B1 (page logic, `...\cloudup-browse-b`, target 62). Next: A2 (thumbs/link/share ledger, target 74) in -a after A1; B2 (files screen, target 65) in -b after B1; Main reviews every receiver diff line; M3 secret via `receiver/tools/make-secret.mjs` (password out of repo, `git check-ignore receiver/secret.js`); `clasp push` + `clasp deploy -i <existing id>`; M6 live checks; privacy.html line (M9d). Decisions: keep global login throttle; no sweep trigger (scope stays drive+external_request, lazy sweep only); Android #files button later.
1. APK delivered 12-12 11:55 (owner picked file host): https://gofile.io/d/Mib745xl (guest upload, md5 d8b21b55...; response incl. guestToken for deletion in `builds/gofile-upload.json`, gitignored, never print). Wait for the owner's real-phone test; gofile guest files can expire when not downloaded.
3. iPhone users: web link https://mychatgptforgameu-star.github.io/cloudup/ (APK is Android only; native iOS needs Apple Developer US$99/yr, owner's call). 12-12 commit 16ae660: `apple-touch-icon.png` + iOS meta (`index.html:10-13`), MAX_CONCURRENT 3 (`app.js:15`), CHUNK_SIZE 16 MiB (`config.js:14`), sw cache v6; tests 37/37; live verified. iOS web uploads stop when Safari is closed or the screen locks.
4. Web UI redesign LIVE 12-12 (commit 02ef1b0, owner: "ทำ ui ให้มันสวย ๆ และตัวหนังสือ น้อย ๆ"): matches Android (blue gradient #1E88E5->#26C6DA, cloud logo), 5 strings on ready screen, sticky `ส่งเลย`, compact rows, done banner, dark mode, blue `icon.svg`/`apple-touch-icon.png`, sw cache v7. Fable AD 7 -> 8.5/10 (`C:\Users\U\kimi-work\cloudup-shots\AD-2.md`); shots script `...\cloudup-shots\shoot.mjs <siteDir> <outDir>` (mock mode, 390x844 + 390x664); work copy `C:\Users\U\kimi-work\cloudup-web-ui`. Not seen on real iPhone Safari.
2. Owner phone test: install (allow "unknown apps"), pick photos, check speed. Release key: debug keystore of this PC (`~/.android/debug.keystore`); updates must be built here or users reinstall.

## Open problems
- Anyone with the app/link can upload into the owner's Drive (no key); 5 GB per file cap.
- Upload speed is bounded by the phone's network; the PC backup (restic, 30% Drive cap) does not affect phones.
