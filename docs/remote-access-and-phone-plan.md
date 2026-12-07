# Kula everywhere: your files in the cloud, Claude from anywhere, and the phone app

Updated 2026-12-02. Parts 1 and 2 are built and tested locally. Part 3 (in-app setup and storage view) and the phone app are next.

## What it is, in plain words
Each person who wants it gets their **own** private cloud space on their **own free Cloudflare account**. Nobody runs a server for them and
nobody (including the person who built Kula) can see their files.
- **Everything they pick is stored encrypted.** The key is made on their device; Cloudflare only ever holds scrambled chunks.
- **Notes and PDF text can also be searchable by Claude** (claude.ai, phone, Claude Code), even with the laptop off. This is a second, opt-in layer per folder.
- **Photos and big files are stored but never readable** by Claude or Cloudflare.

## How it's built
```
Kula (laptop, later phone)
  | seals everything with keys made on the device (recovery key shown once)
  v
kula-mcp Worker (the person's own Cloudflare)
  - R2 bucket: encrypted 8 MB chunks + one encrypted file list.      The Worker does NOT have this key.
  - Durable Object (SQLite): notes + PDF text, sealed. Search index = keyed hashes of words, not words.
        Worker gets only CONTENT_KEY + SEARCH_KEY, so it can open a note only while answering Claude.
  - /mcp with sign-in (OAuth 2.1, one passphrase): kula_search/list/read/grep/backlinks/propose_change
Claude --> /mcp.  Claude's edits are queued, then Kula applies them locally.
```
Code: `relay/kula-mcp/` (Worker), `electron/cloudVault/` (keys, seal, chunked files, PDF text, sync, apply, no Electron dependency),
`scripts/cloud-vault.cjs` (command line, until the Settings page exists), `tests/cloud-vault-tests.cjs` (no network needed).

Verified locally (`wrangler dev`, local R2): 20 MB file stored in 3 encrypted chunks and restored byte for byte; searching the Worker's disk for
words from notes and PDFs finds nothing; PDF text searchable ("podocytes" finds "Podocyte"); `.kula-private` folders never leave the machine, even
through Claude's proposed edits; second sync uploads nothing; edited/deleted files clean up their old chunks; an unplugged drive does not wipe the cloud copy.

### What the cloud can still see
File count, kind (note / PDF / other), sizes, and modified times. Not names, folders, words or contents.
Claude sees whatever it reads in a chat, like any chat. Anyone with the person's Cloudflare login could redeploy the Worker (which holds the two
read keys), so it protects against leaks of the stored data, not against someone who controls the Cloudflare account.

## Part 3: Settings > Reach from anywhere (spec, from Rohan 2026-12-02)
**Setup must be doable by anyone inside Kula, no terminal.** Reuse the existing pattern (`syncKitDeployCloudflare({apiToken})`, `deployCloudflare.cjs`, Settings page `js/settingsPage.js`).
1. "Set up cloud": link to create a Cloudflare token with the exact permissions pre-filled (Workers, R2, KV edit), paste it once.
2. Kula deploys both Workers (sharing relay + `kula-mcp`) in one go, creates the R2 bucket and KV store, sets the secrets from the new key, then forgets the token.
3. Kula shows the **recovery key**, requires the person to confirm it's saved (copy / print / save to password manager), stores the key in the OS secure store.
4. Kula shows the connector address + "Add to Claude" steps and sets the sign-in passphrase.
5. Pairing another device (phone, new laptop): scan a QR / type the recovery key. No other account needed.

### Frozen pairing contract: `kula-cloud-v1` (2026-12-06)

UTF-8, newline-separated (Satchel `CloudPairing.pairFromPayload`; desktop `pairingPayload()`):

```
kula-cloud-v1
<KULA- recovery key>
<https://….workers.dev>   # Worker base, no /mcp
<ingest-token>            # Bearer for /ingest — not the Claude /mcp passphrase
```

Rules: version line required; unknown `kula-cloud-v*` → refuse; ingest token is `tokenEnc` (not `OWNER_PASSPHRASE`); rotating ingest invalidates old QRs; Claude passphrase stays out of this QR. UI: Settings → Online copy → Connect → Show pairing… (QR + Copy). Separate from Syncthing device ID and later `kula-live-v1`.

**The switch:** one master switch plus per-folder choices in everyday words: *Keep a private copy online* and *Let Claude read this*. Folders are off until switched on. Private folders are marked clearly and cannot be switched on.

**Storage view:** how much is online against the free limit (progress bar, warns at 80%); a list by folder with sizes (data already exists: `breakdown()` of the sealed file list + `usage()` from the Worker); what is online-only-stored vs readable by Claude; what is waiting to upload; how many PDFs are scanned images that still need reading (OCR) before Claude can search them (`pdfNeedsOcr`), with a button to run Kula's OCR.

**Saving, explained where people already look:** the existing save pill (`.save-pill`, `data-state`) gets a second line / tooltip: *Saved on this device* → *Uploading* → *Saved and backed up online*, per file, from `state.json` vs the sealed list. One short sentence explains the difference: "Saving puts it on this device. Backing up copies a private, encrypted version online so your phone and Claude can get to it."

### Sharing and editing must keep flowing
- **Sharing stays on Sync Kit** (end-to-end, live co-editing). A recipient needs nothing: the invite carries the sender's relay address. Cloud setup is only for people who want their *own* online copy.
- **Claude's edits must go through Kula's own editor path, not straight to disk,** so co-editors see them live and History/Undo/approval rules apply. The CLI uses a plain file write with a `.kula-bak` copy; Kula swaps in `applyChange` (hook already in `apply.cjs`).
- **Notes shared *with* you are other people's content.** Do not mirror them readable by default: that would put a classmate's notes, unencrypted to them, in your Worker. Ask once per shared workspace.
- Applying a proposal must re-sync that note right away (done in the CLI).

### Other considerations
- **Recovery key = the only way back.** Lose the device and the key and the encrypted files are gone, by design. Say so plainly, make the confirm step unskippable.
- **Deleting propagates.** Today a local delete removes the cloud copy at once (needed to stay inside free storage). Add a 30-day online trash before this is on by default for photos.
- **First upload is slow** (about 9 GB for Rohan's work folders + photos; roughly an hour on a 20 Mbps uplink). It resumes after a stop. Offer "Wi-Fi only" and "pause".
- **Cloudflare free-tier limits to confirm during setup:** R2 free 10 GB (may ask for a card to enable), the Worker's 10 ms CPU per request (batches are kept small; if errors appear, Workers Paid at $5/month fixes it), one stored database capped at 1 GB on free (notes + PDF text are far below that).
- **Search is whole-word, lightly stemmed** ("kidneys" finds "kidney"). Prefix search and Latin plurals (diagnosis/diagnoses, bacterium/bacteria) don't match. Exact text is `kula_grep` (scans the 300 newest notes, or a chosen folder).
- **Scanned PDFs / handwriting** need OCR before Claude can read them. The shared OCR cache is used when present.
- **Background running:** a Kula that's closed can't sync. Run on open, on file changes (debounced) and every few minutes while open; the phone app uploads its own captures.
- **Not yet verified against a real Cloudflare account:** deploying with auto-created R2/KV, the connector sign-in from claude.ai, and the phone's Add-connector flow.

## Android phone app
State (tablet/): Compose, minSdk 29, PDFium + ink + ML Kit OCR + embedded Syncthing. Layout is tablet-first: only `BoxWithConstraints` in Home/Viewer/Board and
`screenWidthDp < 900` in the Study panel. A Pixel 7 Pro (~412 dp) gets the cramped tablet layout. Priorities: (1) phone layout, (2) capture + notes, (3) sync that just works.

1. **Phone layout.** `material3-window-size-class`; one `LocalWindowSize` from `MainActivity`. Compact: bottom navigation (Home, Notes, Capture, Search) replaces the top bar and drawer; pages/outline as a bottom sheet; the floating tool bar becomes a fixed bottom strip with ink hidden by default; Study panel full screen. Medium/Expanded unchanged.
2. **Capture + notes.** Capture screen (text, voice, photo) into the inbox note; Notes list with today's journal pinned; "Share to Kula" target; one-tap home-screen widget. Captures upload themselves to the cloud (same sealed format; Kotlin has AES-GCM + HKDF built in, port `seal`, `keys`, `files`, `readable`).
3. **Sync that just works.** Foreground-service Syncthing with plain-language status ("Up to date", "Waiting for laptop"), battery-optimization prompt, cloud as fallback when off the home network. No technical words in the UI.

Emulators crash Rohan's laptop: test on the Pixel 7 Pro with the `tablet-latest` APK. Changes under `tablet/` build automatically; versionCode = commit count, so it installs over the old one with data kept.
