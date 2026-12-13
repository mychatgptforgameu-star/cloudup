# Handoff
Updated: 2026-12-14 05:10 (session b46947)

## Status
- Server: Apps Script `receiver/Code.js` (exec URL in `config.js` UPLOAD_ENDPOINT and `android/app/build.gradle.kts`): POST start -> Drive resumable URL; files land in the OWNER's Drive `อัปจากมือถือ/<yyyy-MM-dd>/<sender>` (blank name -> ไม่ระบุชื่อ, `receiver/Code.js:35`). Upload needs no login; viewing needs the password. Redeploy from PowerShell in `receiver\`: `clasp push -f`, `clasp update-deployment <id>`.
- Web LIVE https://mychatgptforgameu-star.github.io/cloudup/ = https://is.gd/upakat (permanent). No-login PWA, title "อัพข้อมูลขึ้นอากาศ", dogs+bunny backdrop `bg-dogs.webp` on the upload screen.
- Android app `android/` DONE 12-12 (Kotlin/Compose/WorkManager, `builds/CloudUp-1.0.apk`, delivered via gofile, `builds/gofile-upload.json` gitignored, never print its token). Old title, no sender field/backdrop parity (owner not asked).
- iOS app `ios/` built + CI green (run 48985921077); waits for Apple enrollment approval, then P14 steps (bundle id, ASC key, 4 secrets); first TestFlight upload needs the owner's OK.

## Planner merge (owner 12-14: felt-craft planner, every menu works, "ใส่รวมจ๊ะ", Higgsfield unlimited)
- Spec `planner/SPEC.md`. Routes: `#/plan` default grid (groups อัพขึ้นอากาศ / วางแผน / บันทึก), `#/f/<id>`, `#/calendar`, `#/notes`, `#/menu`, `#/upload` (old upload screen), `#files`.
- Data only on the phone: localStorage `cloudup.planner.v1` (`planner/store.js`); backup/restore JSON + "สำรองขึ้นอากาศ" in เมนู (`planner/shell.js` restoreBackup ~:475, 20 MB cap).
- Code: Main helpers `planner/{dom,util,store,registry}.js`, `planner/base.css`; [Kimi] `planner/shell.{js,css}`, `planner/features/{matrix,routine,bills,weekly,reading,savings,notes,events}.{js,css}`, integration `app.js` (planner ~:218, applyRoute ~:411), `index.html`, `style.css` (meadow above tab bar), `manifest.webmanifest`, `sw.js` CACHE cloudup-v22 with planner files in SHELL.
- Main fixes: `shell.js:322` appendChild (quick sheet crash), quick sheet no stray submit, backup toast names "ส่งเลย", upload grid 3 cols `.ps-grid-upload`, `--p-muted #85695b`, matrix text wrap, savings cells `shortAmount()` ("1k") in `planner/features/savings.js`, `.ps-root` padding-bottom 150px.
- Art: 17 Higgsfield gpt_image_2_6 felt images, raw `D:\work\_data\cloudup-art\raw\`, cut `tools/cut.py` (rembg) / `tools/meadow.py` (multiply bake, no rembg) -> `planner/art/*.webp` (~290 KB).
- Checks: `npm.cmd test` 273/273; headless `C:\Users\U\kimi-work\cloudup-live\planner\shots.mjs <base> <outDir>` (seeded data, 11 routes, quick sheet, add+reload persistence, empty states); s4 clean (no overflow, no 404). Local server: `python -I -m http.server 51111 --bind 127.0.0.1` in repo.
- Art pass 12-14 (commit 66cf3ba, sw v23, live OK): Main scored 7/10 (Fable blocked) -> felt menu icons `planner/art/menu-{backup,cloud,restore,clear}.webp`, felt quick upload row, larger icons (`planner/shell.css` .ps-page-icon 48, .ps-tab-art 34, .ps-quick-icon 40, .ps-menu-emoji 44).
- DONE: commit a5b35a1 pushed, live sw v22, live headless run (`shots.mjs <live> live1`) all routes OK, add+reload persists, art 200. Endomid s4/s5 clean (tab bar overlap only in full-page captures). Fable art score failed: gateway 500 "native fable: configured Console key" (not retried; no substitute).

## ACTIVE: diary feature (owner 12-14 screenshot: diary editor page + 9-tool bottom toolbar, all must really work)
- Spec `planner/DIARY-SPEC.md`; constants `planner/features/diary-const.js` (Main). Toolbar = พื้นหลัง, รูปภาพ, สติกเกอร์, อีโมจิ, ตัวอักษร, รายการ, แท็ก, อัดเสียง, วาดรูป.
- Merged in working tree (UNCOMMITTED): [Kimi] `planner/media.js` (IndexedDB `cloudup.media`), `planner/features/diary.js` (model+feature), `diary-tools.js/.css`, `diary-list.js`, `diary.css` + 4 test files; Main: `planner/shell.js` (createMediaStore, backupMediaRefs, MAX_BACKUP_BYTES 200 MB, ctx.media/ctx.setChrome, backup/restore/clear incl. media), `shell.css` `.ps-no-header`, `registry.js` (diary after savings), `index.html` css links, `sw.js` cloudup-v24, `tests/planner-core.test.mjs:90` count 9, art `planner/art/{diary,mood-*,st-*}.webp`. `npm.cmd test` 330/330 with editor stub.
- RUNNING: [Kimi] editor agent -> `C:\Users\U\kimi-work\cloudup-diary-editor\` (`diary-editor.js/.css` + test). `planner/features/diary-editor.js` in repo is Main's stub; `diary-editor.css` missing (sw SHELL lists it).
- Then: merge editor, tests, shots.mjs diary route + editor/panel shots, Endomid (shots + new art), commit [Kimi] + push, poll live sw v24, WORKLOG, md_index, owner report (data/photos stay on phone, backup incl. media, not phone-tested).
- Frame/briefs `C:\Users\U\kimi-work\cloudup-diary-common\`.

## Next steps
1. Wait for the owner's real-phone feedback on the planner; Fable art score once the gateway serves Fable again (minor: notes pin badge near card edge).
2. Owner open items: Apple approval -> TestFlight; native app parity (title/backdrop/planner); test files in owner's Drive `อัปจากมือถือ/2026-12-12/` (ทดสอบระบบ, apptest*) — never delete without asking.

## Key decisions (Main, owner delegated)
- Planner light-only felt theme; upload group first in the grid; dogs photo stays on the upload screen; felt meadow (felt dogs + bunny, text-described, owner photo never sent to Higgsfield) on planner screens.

## Open problems
- Anyone with the link can upload into the owner's Drive (no key); 5 GB per file cap.
- iOS web uploads pause when Safari closes/locks (resume ledger `resume.js` continues on re-pick).
- Not tested on a real phone: planner, files-screen overlay.

## Secrets (never print/open)
- `receiver/secret.js` (gitignored), view password `C:\Users\U\.backup\cloudup\view-password.txt` (owner only, in chat), `~/.clasprc.json`, gofile guestToken.
