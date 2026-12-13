# Sharing: two-machine test (host on Windows, guest on a Mac or second PC)

Goal: prove the whole flow works for real, not only in tests. Takes about 30 minutes. Never paste a Cloudflare token, relay password or invite into chat or screenshots. Send the invite link privately (message, not a public place).

## 0. Lock the relay (host, once)
1. Kula → Settings → Sync Kit → **Deploy cloud relay**, paste a Cloudflare token with Workers edit rights. Kula makes a password and stores it.
2. Press **Check share path**. It must say "Share path OK". If it says "no password", deploy again.
3. Pass: opening `https://<your-worker>/v1/workspaces/x/meta` in a browser returns `relay-needs-token`, not an error page about storage.

## 1. Share (host)
1. Make a small workspace: Home → workspace menu → add a note, a PDF with one highlight, and an image.
2. Workspace ⋯ → **Share…** → copy the invite link.
3. Pass: the link starts `kula://join/v1/` and has a long text after `#`.

## 2. Join (guest)
1. Install the latest Kula build (Mac: `desktop-mac-latest`; right-click → Open the first time).
2. Try both ways and note which works: (a) click the invite link; (b) Home → Join → paste it.
3. Pass: the workspace appears with all three files, and the verification code matches the host's.
Mac extra: if clicking the link does nothing, record it. Paste-join is the fallback.

## 3. Live editing
1. Both open the same note. Host types a sentence; it shows on the guest within 2 seconds. Guest types; it shows on the host.
2. Both type in the same line at once. Pass: no text lost, both edits kept.
3. Guest highlights on the PDF; the host sees the mark.
4. Guest goes offline (Wi-Fi off), edits, reconnects. Pass: the edit merges in without a conflict copy.
5. Close and reopen on both. Pass: same content, nothing duplicated.

## 4. Safety
1. Host's private folders (for example Personal Documents) are not in the workspace.
2. Wrong key: edit one character of the `#...` part, try to join. Pass: refused.
3. Remove the password from the link (`token=`) and join. Pass: refused with a clear message.

## 5. Offline pack (no relay)
1. Host: workspace ⋯ → save a `.kula-share` pack. Guest: open it. Pass: same three files.

## Record
For each step write Pass / Fail / Skipped and what you saw. Send fails to the Kula thread with the exact message on screen (no tokens).
