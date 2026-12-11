# CloudUp (อัปขึ้นคลาวด์) — Android

Friends pick photos, videos and files, optionally type a sender name, and the app
uploads them into the owner's Google Drive with no login. Uploads continue with
the screen off, show a progress notification, and are queued durably. The app is
also a share target for images, videos and any file.

## Build

    powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1

`build.ps1` applies the CPU gate and heavy-job slot, runs Gradle hidden with
`--no-daemon`, and defaults to `testDebugUnitTest assembleDebug`. The release APK
is built with:

    powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 -Tasks "assembleRelease"

APK output: `app/build/outputs/apk/debug/app-debug.apk` and
`app/build/outputs/apk/release/app-release.apk` (debug-signed, R8 enabled).

## Server contract (5 lines)

1. `POST` the endpoint with `Content-Type: text/plain;charset=utf-8` and JSON
   `{action:"start", fileName, mimeType, size, sender}`; the 302 is followed as a GET.
2. Answer: `{ok:true, uploadUrl}` or `{ok:false, error:bad_size|drive_...|server}`; 5 GB max.
3. PUT bytes to `uploadUrl` with `Content-Range: bytes <start>-<end>/<total>`, 16 MiB chunks.
4. `308` + `Range` means keep going; `200/201` means done; 404/410 means a new session.
5. `PUT` empty with `Content-Range: bytes */<total>` queries the stored range.

## Tests

29 JVM unit tests in `app/src/test/java/th/cloudup/app/core/UploadCoreTest.kt`
(MockWebServer, no real server calls) cover the whole start/upload/resume/retry
protocol. `gradlew testDebugUnitTest` runs them.
