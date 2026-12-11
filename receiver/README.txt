CloudUp receiver — Google Apps Script web app
============================================

What it does: friends open the CloudUp page and upload files with no login.
The script runs as the owner, returns a Drive resumable-upload URL, and the
browser PUTs the bytes straight to Drive: "<root>/<yyyy-MM-dd>/<sender>" in
My Drive (root "อัปจากมือถือ", sender cleaned, default "ไม่ระบุชื่อ", max 5 GiB).
CORS is granted to https://mychatgptforgameu-star.github.io only.

Interface:
  GET  -> {"ok":true,"app":"cloudup"}
  POST {"action":"start","fileName":"a.jpg","mimeType":"image/jpeg","size":12345,"sender":"annis"}
    -> {"ok":true,"uploadUrl":"...","folder":"อัปจากมือถือ/2026-12-12/annis"}
    -> {"ok":false,"error":"bad_json|bad_action|bad_size|drive_<status>|server"}
  Then PUT the bytes to uploadUrl with the same Content-Type/Content-Length.

Deploy (owner, once, in this folder):
  clasp create --type webapp --title "CloudUp receiver"
  clasp push -f
  clasp deploy --description v1
Authorize once when prompted (Drive + external request). Put the returned
/exec web app URL into the page configuration; no redeploy after that.
