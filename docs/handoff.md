# Handoff
Updated: 2026-12-16 04:15 (session b46947)

## DONE 2026-12-16 04:15: note colours 5->14 + felt-sticker icons (owner "ขอเปลี่ยนสี หลายๆสีได้และมีไอคอนน่ารักๆ"), 55b6a87, sw v39 live
- `planner/features/notes.js` NOTE_COLORS (first 5 unchanged), NOTE_ICONS = diary-const STICKERS names, note field `icon`; editor top bar pf-ne-colorbtn / pf-ne-iconbtn toggle pf-ne-panel; card takes note colour. Probe `C:\Users\U\kimi-work\cloudup-live\noteiconprobe.mjs <base> <width> [shotDir]` 390/320 PASS.

## DONE 2026-12-16 04:00: full-screen note editor (owner screenshot "ให้มีช่องพิมข้อความเหมือนเขานะ"), de65eaf, sw v38 live
- `planner/features/notes.js` openEditor (classes `pf-ne-*`, CSS `notes.css:96-205`): round back ←, title "หัวข้อ...", editorStamp date, white body card, colour dots, 🗑 for existing; leaving (back/Escape/unmount) saves, blank new dropped. Model: optional `title`, noteHeading, editorStamp. Quick-add sheet unchanged. Probe `C:\Users\U\kimi-work\cloudup-live\noteedprobe.mjs <base> <width> [shotDir]` 390/320 PASS.

## DONE 2026-12-16 03:45: empty-state add buttons (owner circled โน้ตด่วน "ยังไม่มีโน้ต เพิ่มเลย + เพิ่ม"), 06b7c86, sw v37 live
- `planner/features/notes.js:233-234` text + "+ เพิ่ม" -> openAdd; `planner/features/savings.js:256` "+ เพิ่มเป้าหมาย" -> openGoalSheet(null); `planner/base.css` `.p-empty .p-btn` margin. Other features already had add buttons. Probe `C:\Users\U\kimi-work\cloudup-live\emptyprobe.mjs <base> <width> [shotDir]` 390/320 PASS.

## Status
- Server: Apps Script `receiver/Code.js` (exec URL in `config.js` UPLOAD_ENDPOINT and `android/app/build.gradle.kts`): POST start -> Drive resumable URL; files land in the OWNER's Drive `อัปจากมือถือ/<yyyy-MM-dd>/<sender>` (blank name -> ไม่ระบุชื่อ, `receiver/Code.js:35`). Upload needs no login; viewing needs the password. Redeploy from PowerShell in `receiver\`: `clasp push -f`, `clasp update-deployment <id>`.
- 12-14 14:40 upload hang fix (owner: stuck at 92%, 2ee03f3, sw v30, live): `app.js` uploadFetch -> xhrPut (stall watchdog STALL_MS 30 s / REPLY_MS 60 s, TimeoutError), timedFetch, startWithRetry (45 s x3), autoRetry (x2), MAX_CONCURRENT 4; `uploader.js` progress after each 308. Test: `C:\Users\U\kimi-work\cloudup-live\upstall2.mjs <base>` (fake Apps Script + Drive via page.route; hung start + hung chunk). Real phone not tested.
- 12-14 DONE (2850c08, sw v31): Files screen LINE-style swipe row. 23:30 owner: delete felt slow -> optimistic: row leaves on confirm, server in background, failure puts it back (5874816, sw v32, test M36b). 12-15 owner: first tap after swipe was swallowed (mobile Chrome drops the click) -> action buttons fire on pointerup (`actionButton` app.js TAP_SLOP), tap on open row closes on lift (ed2944f, sw v33). Touch probes: `C:\Users\U\kimi-work\cloudup-live\tapprobe2.mjs`, `touchtap.mjs`, `folderopen.mjs` (CDP touch). 12-15 folders get ลบ too (5ece2fa, sw v34, receiver @8): `receiver/Code.js` handleTrash_ trashes folders, refuses the cached root id; `ensureFolder` skips `isTrashed()` folders (upload after trashing today makes a new day folder). Probe `folderdel.mjs`. Swipe left -> ซ่อน (this phone only, localStorage `cloudup.hidden.v1` browse.js:8, toggle `buildToggle` app.js:661) / ลบ (confirm, then receiver action `trash` -> Drive trash, 30-day restore; files only). Code: `app.js:446` requestTrash, `app.js:488` wireSwipe, `app.js:585` buildRow, `browse.js:598` trash, `receiver/Code.js:106` dispatch, `receiver/Code.js:682` handleTrash_ (token + ticket + not-folder checks). Receiver deployed  "v7 trash action". Tests npm 357/0, receiver 103/0; headless swipetest 390/320 PASS. NOT tested: real phone touch, real Drive trash. `mock.js` has no trash (answers bad_action under ?mock=1).
- Web LIVE https://mychatgptforgameu-star.github.io/cloudup/ = https://is.gd/upakat (permanent). No-login PWA, title "อัพข้อมูลขึ้นอากาศ", dogs+bunny backdrop `bg-dogs.webp` on the upload screen.
- Android app `android/` DONE 12-12 (Kotlin/Compose/WorkManager, `builds/CloudUp-1.0.apk`, delivered via gofile, `builds/gofile-upload.json` gitignored, never print its token). Old title, no sender field/backdrop parity (owner not asked).
- iOS app `ios/` built + CI green (run 48985921077); waits for Apple enrollment approval, then P14 steps (bundle id, ASC key, 4 secrets); first TestFlight upload needs the owner's OK.

## DONE 2026-12-16 03:00: account page "บัญชีผู้ใช้งาน" (owner screenshot: "เมนูให้มีครบแบบเขาเลยนะ แล้วก็ใช้ได้จริงทุกปุ่มนะจ๊ะ"), sw v36, receiver @10 "v10 backupStart"
- Contract `C:\Users\U\kimi-work\cloudup-account\CONTRACT.md`. Page `planner/account.js` renderAccount (route `#/account`, first row of เมนู `planner/shell.js` profileRow); profile name/avatar in store section `profile` (in backups); settings localStorage `cloudup.account.v1` (deviceId, autoBackup, lastBackupAt/Where, lastAutoAt).
- สำรอง Google Drive = hook `backupToDrive` (`app.js`) -> receiver `handleBackupStart_` (`receiver/Code.js`, folder อัปจากมือถือ/สำรองข้อมูล/<name · id6>, `pruneBackups_` keeps 10 per device via appProperties cloudupBackup). สำรอง iCloud = navigator.share (NotAllowedError -> second tap) else download. Auto = `planner.autoBackupIfDue()` 3 s after boot + on visible, daily.
- Tests npm 424/0, receiver 136/0. Probe `C:\Users\U\kimi-work\cloudup-live\accprobe.mjs <base> <width> [shotDir]` + `accmeasure.mjs` PASS 390/320; shots `D:\work\_data\cloudup-art\shots-account`. Live @10 answers bad_device/bad_size. NOT tested: real phone, real Drive backup upload (no test files written to owner's Drive), iOS share sheet.

## DONE 2026-12-16: files-screen upgrades (owner: "1 ขอปุ่มล็อคเอ้า 2 ปุ่มค้นหา 3 ปุ่มจัดไฟล์ให้เป็นระเบียบ 4 ปุ่มตั้งชื่อไฟล์ให้เป็นระเบียบ"), sw v35, receiver @9 "v9 search + rename"
- Contract `C:\Users\U\kimi-work\cloudup-tidy\CONTRACT.md` (Main readings, owner may change: top logout `#files-logout-top`; search box = instant filter of loaded rows + Enter/ค้นหา = server `search` over the upload tree (≤100, path line); จัดเรียง = sort/type chips, view only, localStorage `cloudup.view.v1`; ตั้งชื่อให้เป็นระเบียบ = `tidyNames` browse.js `<date>_<type>_<NNN>.<ext>`, confirm, optimistic, เลิกทำ 30 s; swipe เปลี่ยนชื่อ on file rows; server keeps `appProperties.origName`).
- Code: `browse.js` typeWord/viewItems/filterItems/tidyNames, search/rename/loadMore; `app.js` requestTidy/requestUndo/requestRename/buildSearchHead; `receiver/Code.js` handleSearch_/walkTree_ (Drive query `or`, tree cache `cloudup.tree` 300 s), handleRename_/renameOne_ (token + ticket, refuses root/folders/trashed). Tests npm 399/0, receiver 123/0.
- Probe `C:\Users\U\kimi-work\cloudup-live\tidyprobe.mjs <base> <width> [shotDir]` (fake server, all 4 features + first-tap rename) PASS at 390/320; shots `D:\work\_data\cloudup-art\shots-tidy`. NOT tested: real phone, real Drive search/rename (never rename the owner's real files for testing).

## Planner merge (owner 12-14: felt-craft planner, every menu works, "ใส่รวมจ๊ะ", Higgsfield unlimited)
- Spec `planner/SPEC.md`. Routes: `#/plan` default grid (groups อัพขึ้นอากาศ / วางแผน / บันทึก), `#/f/<id>`, `#/calendar`, `#/notes`, `#/menu`, `#/upload` (old upload screen), `#files`.
- Data only on the phone: localStorage `cloudup.planner.v1` (`planner/store.js`); backup/restore JSON + "สำรองขึ้นอากาศ" in เมนู (`planner/shell.js` restoreBackup ~:475, 20 MB cap).
- Code: Main helpers `planner/{dom,util,store,registry}.js`, `planner/base.css`; [Kimi] `planner/shell.{js,css}`, `planner/features/{matrix,routine,bills,weekly,reading,savings,notes,events}.{js,css}`, integration `app.js` (planner ~:218, applyRoute ~:411), `index.html`, `style.css` (meadow above tab bar), `manifest.webmanifest`, `sw.js` CACHE cloudup-v22 with planner files in SHELL.
- Main fixes: `shell.js:322` appendChild (quick sheet crash), quick sheet no stray submit, backup toast names "ส่งเลย", upload grid 3 cols `.ps-grid-upload`, `--p-muted #85695b`, matrix text wrap, savings cells `shortAmount()` ("1k") in `planner/features/savings.js`, `.ps-root` padding-bottom 150px.
- Art: 17 Higgsfield gpt_image_2_6 felt images, raw `D:\work\_data\cloudup-art\raw\`, cut `tools/cut.py` (rembg) / `tools/meadow.py` (multiply bake, no rembg) -> `planner/art/*.webp` (~290 KB).
- Checks: `npm.cmd test` 273/273; headless `C:\Users\U\kimi-work\cloudup-live\planner\shots.mjs <base> <outDir>` (seeded data, 11 routes, quick sheet, add+reload persistence, empty states); s4 clean (no overflow, no 404). Local server: `python -I -m http.server 51111 --bind 127.0.0.1` in repo.
- Art pass 12-14 (commit 66cf3ba, sw v23, live OK): Main scored 7/10 (Fable blocked) -> felt menu icons `planner/art/menu-{backup,cloud,restore,clear}.webp`, felt quick upload row, larger icons (`planner/shell.css` .ps-page-icon 48, .ps-tab-art 34, .ps-quick-icon 40, .ps-menu-emoji 44).
- DONE: commit a5b35a1 pushed, live sw v22, live headless run (`shots.mjs <live> live1`) all routes OK, add+reload persists, art 200. Endomid s4/s5 clean (tab bar overlap only in full-page captures). Fable art score failed: gateway 500 "native fable: configured Console key" (not retried; no substitute).

## Diary feature DONE (owner 12-14 screenshot: editor page + 9-tool toolbar, all working; owner asleep, delegated all picks)
- Commit 3523949, sw cloudup-v24. Spec `planner/DIARY-SPEC.md`; constants `planner/features/diary-const.js`.
- Files: `planner/media.js` (IndexedDB `cloudup.media`/`blobs`, memory fallback), `planner/features/diary.js` (model+feature), `diary-list.js` + `diary.css` (list; sticker thumb fallback in card()), `diary-editor.js/.css` (page, TOOLS ~:143, ICON_PATHS ~:105), `diary-tools.js/.css` (photos, stickers, emoji, voice, draw). Shell: `planner/shell.js` backupMediaRefs/MAX_BACKUP_BYTES 200 MB, ctx.media + ctx.setChrome; backup JSON carries `media`.
- Checks: `npm.cmd test` 342/342; headless `C:\Users\U\kimi-work\cloudup-live\planner\shots.mjs` (diary route, all 9 tools incl. photo filechooser + fake mic), `persist.mjs` (photo survives reload), `backup.mjs` (backup -> clear -> restore keeps photo). Endomid: toolbar 9 icons at 390/320 px, list/editor/panels clean, new art transparent + felt.
- Not done: real-phone test (mic/camera permissions, iOS Safari IndexedDB). Minor: tool sheets have no Escape close (ยกเลิก button only).

## Owner's dogs in the app DONE (12-14, commit 9778bf4, sw v25)
- 12-14 13:15: plan-page heading "เลือกเทมเพลตที่คุณชอบ" removed on owner ask (ffdf0f1, sw v26, live); `.ps-heading` CSS deleted.
- 12-14 13:30: upload-page dogs+bunny backdrop removed on owner ask (e5e0c46, sw v27, live): `style.css` rule gone, `bg-dogs.webp` out of sw SHELL (file kept, unused). Upload/files pages now plain.
- 12-14 13:50: meadow strip (all planner routes, `style.css` ::before) now `planner/art/meadow-pets.webp`: Higgsfield edit removed felt puppies from our meadow (raw `D:\work\_data\cloudup-art\raw\meadow-nodogs-b.png`), duo photo sticker composited locally by `tools/meadow_pets.py b 220 290 0.48 560` (6333d80, sw v28, live). Old `meadow.webp` unused. Empty-state art in all 8 features = `empty-pets.webp` (Miso+Sarang bonnet sticker, sw v29); old `empty.webp` unused.
- มีโซ = left long-haired Maltese, ซาราง = right fluffy bichon (assumed from photo order). Photos local only `D:\work\_data\cloudup-art\photos\`; cutter `D:\work\_data\cloudup-art\tools\pets.py` (vertical split; flood_split abandoned: ate faces).
- Plan page greeting card `planner/shell.js` petHero() (time-of-day hello, alternates `pet-duo`/`pet-duo-hat` daily, name pills), CSS `.ps-pets*` end of `planner/shell.css`. Diary stickers miso, sarang, pets, pets-hat first in `planner/features/diary-const.js` STICKERS.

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
