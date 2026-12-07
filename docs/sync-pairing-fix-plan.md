---
type: project-note
date: 2026-12-07
project: Kula
status: active
tags: [type/project-note, kula, sync, pairing]
source: code audit this session (no phone available; phone-side behaviour is inferred, not observed)
last-verified: 2026-12-07
---

# Sync, pairing and live editing: audit and fix plan

Goal: one Settings tab on the laptop for everything that syncs or shares, and **one QR** that sets the phone up for all of it.

## What exists today (3 separate systems, 3 setup paths)

| Path | Laptop code | Phone side | Set up how |
|---|---|---|---|
| **A. Files (Syncthing)** | `js/syncPanel.js`, `electron/syncEngine.cjs`, bundled `vendor/syncthing` | Satchel does not run Syncthing (`VaultAccess.kt`); needs the separate Syncthing app | Own modal under Connections ("device-sync"); phone adds laptop by its device-ID QR, picks the folder by hand |
| **B. Online copy (Cloudflare Worker `kula-mcp`)** | `electron/cloudVault/*`, `cloudVaultHost.cjs` | `CloudPairing.kt` (`kula-cloud-v1`) | Settings → Online copy: Cloudflare token, passphrase, recovery key |
| **C. Live editing (Cloudflare relay)** | `electron/syncKitHost.cjs`, `relay/cloudflare` | `LivePairing.kt` (`kula-live-v1`) | Settings → Sharing & sync → Advanced → second Cloudflare token + "Deploy cloud" |

Settings today spreads these over: *Sharing & sync* (live pairing button, relay Advanced, "Your devices" link out to A, Google Drive, bundles), *Online copy* (setup, folders, Connect Claude, and the only "Pair phone" QR button), plus a modal for A. Two different Cloudflare tokens and two different Workers are needed for B and C.

## Findings, path by path

### Path 0: the one QR (the thing that failed)
1. **Most likely cause of "phone never accepted any key":** the combined `kula-phone-v1` format was written 2026-12-06 20:50 (`js/phonePairing.js`, `PairingScan.kt`). There is **no built APK** in the repo, so the Satchel on the phone almost certainly predates it. An older Satchel hands the whole text to `CloudPairing.pairFromPayload`, which takes the first line (`kula-phone-v1`) as a recovery key and rejects it. Not verified on the phone: check Satchel's version first.
2. **The QR has no Syncthing content at all.** Even with a current Satchel it can only ever set up B and C. A is a different QR (the laptop device ID, in `syncPanel.js`) scanned in a different app.
3. **The phone code is only reachable when B is already set up** (Settings → Online copy → Connect → Pair phone). Without B there is no button; the only code left is live-only, in Sharing & sync. Satchel's own instructions point at that buried path.
4. **Density:** the 349-character code needs QR version ~14 (73×73 modules) drawn at 320 px, about 4 px per module in a 26 rem dialog. Scannable on a good camera, marginal on a dim one. Fine to keep if the content grows only slightly; it will not survive adding Syncthing and a second token unchanged.
5. **Silent half-pair:** if no relay is configured, `personalLivePairingPayload` emits an empty relay URL (`resolveRelay({ startLocal:false })` returns null and no default is baked in). The phone reports "Paired: live editing" but can never connect. Same for a code made before the Worker exists.

### Path A: Syncthing
- Laptop engine and panel exist and are tested (`tests/syncthing-client-tests.mjs`). Pairing is two manual hops: phone adds laptop ID, laptop clicks Accept on "wants to connect", then folder offers must be accepted.
- Satchel setup step 2 tells the user to pick a folder "Syncthing already keeps in sync", assuming this was done elsewhere.
- Not yet checked: whether Syncthing-Android can be driven for the add-device step (its intent API does not add devices). The `tablet/syncthing` module does embed and drive its own Syncthing over REST (`SyncthingApi.kt`), which is the model to reuse.

### Path B: Online copy
- Crypto parity looks right (same base32 alphabet, same HKDF labels in `keys.cjs` and `Keys.kt`), and `PairingScanTest.kt` plus `phone-pairing-tests.mjs` pass on the shared sample. Not run end to end against a real Worker from a phone.
- Heavy setup: 7 written steps on Cloudflare's site, then a recovery key to save, then passphrase. Reasonable, but it is separate from C.

### Path C: Live editing
- Needs a relay URL. Sources, in order: Settings (`relayUrl`), a baked default (`getDefaultRelay`, empty in this repo), a local LAN relay. The phone gets a LAN URL only if the laptop was already running it, and `startLocal:false` means the payload usually carries no relay.
- Separate deploy button and token from B, in an Advanced `<details>` the user is told to ignore ("Usually leave this alone").

## Plan (each step is independently shippable; do in this order)

### Step 1. Unblock the scan today (phone side, small)
- Build and install a current Satchel (`satchel/gradlew assembleDebug`), then re-test the existing QR. If it pairs, cause 1 is confirmed and path 0 is mostly a UX problem.
- Make failures explicit: Satchel shows exactly which part failed and why; "Paired: live editing" with an empty relay becomes "Paired, but no relay yet: set one up on the laptop".
- Laptop refuses to show a live part with no relay (say so instead of emitting a dead code).

### Step 2. Settings reorganisation (laptop, no new behaviour)
One top-level tab, **Sync & devices**, replacing *Sharing & sync* and *Online copy*. Sub-tabs, not more words:

| Sub-tab | Holds |
|---|---|
| **Phone & devices** | The single "Pair a device" button + list of paired devices and their state (files / online copy / live) |
| **Files** | Syncthing on/off, device list, folder chooser (move `syncPanel.js` content in; keep the modal as a deep link) |
| **Online copy** | Existing Overview / Folders / Connect Claude tabs, unchanged |
| **Live & sharing** | Name on shared docs, Share-with-people status, relay |
| **Advanced** | Relay modes (Cloudflare / URL / same Wi-Fi), Google Drive, note bundles, recovery key |

Rules: every row says what it does in one line; status dots (green/amber/red) replace explanatory sentences; the "Cloud" token form lives in exactly one place (Step 4).

### Step 3. One code, three parts (`kula-phone-v2`)
Add a Syncthing block next to the cloud and live blocks:
```
kula-phone-v2
kula-sync-v1   <laptop device ID>, <folder ID "organized">, <device name>
~~~
kula-cloud-v1  ...
~~~
kula-live-v1   ...
```
- `phonePairing.js` and `PairingScan.kt` gain a third kind; v1 codes keep working (both parsers already tolerate single blocks).
- Shortest QR: drop the device label, shorten tokens, or send long values by reference if the code goes past ~450 characters. Keep the on-screen QR at 360 px.
- The button works with any subset set up, and lists what the code contains ("files, online copy, live") before showing the QR.

### Step 4. Syncthing finished by the scan (the hard part)
Decision needed (see below). Recommended: Satchel embeds the same Syncthing engine the tablet app already uses, so the scan can add the laptop device and the folder with no second app.
- Laptop: while the pairing dialog is open, auto-accept the first pending device for ~10 minutes (a "pairing window"), share the `organized` folder with it, and close the window. Without this the user must click Accept on the laptop.
- Phone: after the scan, start Syncthing, add the laptop ID, wait for the folder offer, bind it to the vault folder chosen in setup step 2. Show one status line: "Files syncing: 1,204 of 1,300".
- Fallback if embedding is rejected: Satchel copies the device ID and opens Syncthing-Android; laptop pairing window still removes the Accept step.

### Step 5. One Cloudflare setup instead of two
- One token, one "Set up Cloudflare" action deploying both Workers (`relay/kula-mcp` and `relay/cloudflare`), saving the relay URL for live automatically. The same token already has Workers Edit permission.
- The Advanced relay modes remain for custom URLs only.

### Step 6. Verify end to end
- Add a pairing test that feeds the laptop-generated `kula-phone-v2` sample into the Kotlin parser (shared sample already exists for v1).
- Manual script on the phone: scan → three green dots → edit a note on both → watch live cursor → drop a PDF in the vault → appears on the phone.
- Log each part's pairing result locally so the next failure is diagnosable without guessing.

## Decisions needed from Rohan
1. **Syncthing on the phone:** embed Syncthing in Satchel (true one-scan; more work, Satchel ships the engine) or keep the separate Syncthing app with a copy-ID helper (less work, still one manual hop)?
2. **One token for both Workers** (Step 5): OK to deploy both from one Cloudflare token?
3. **Pairing window:** auto-accept the first device that appears for 10 minutes while the QR is shown: acceptable, or require a tap on the laptop?
4. Which Satchel build is on the phone now (to confirm cause 1)?

## Not verified
Nothing here was run on a phone. The JS pairing tests pass (7 of 7); the Kotlin tests and the Android build were not run this session.

## Status 2026-12-07 (decisions: keep separate Syncthing app, one token for both Workers, require a tap on the laptop)
Done in code (laptop JS tests pass: phone-pairing 9/9, sync-kit 17/17; Settings rendered in a stubbed browser page; **not** run on a real phone, **Kotlin tests and the Android build not run**):
- Step 2: Settings now has one **Sync & devices** group with tabs Phone & devices / Online copy / Live & sharing / Advanced sync (`js/settingsPage.js`). One "Pair a device" button with status dots; the old Pair phone row and the live-only pairing button are gone.
- Step 3: `kula-phone-v2` adds a `kula-sync-v1` block (laptop Syncthing ID, folder, name). Satchel copies the ID and opens the Syncthing app (`SatchelViewModel.applySyncHint`). QR drawn larger at error level L.
- Step 1 (partial): the laptop refuses a live code with no relay (an empty line used to shift the token and label up a line on the phone).
- Step 5: Online copy setup also deploys the live relay with the same Cloudflare token (failure there is reported, never undoes the online copy).
- Step 4 (tap): unchanged, the laptop already shows "wants to connect" with Accept under Files.
Not done: new APK (needs the CI build; no JDK 17 or Gradle cache on this PC), end-to-end phone test.
