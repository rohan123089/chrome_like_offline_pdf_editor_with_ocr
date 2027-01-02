# Shared clipboard (phone ↔ laptop)

Updated 2026-12-27.

## What it is

A 7-day ring of everything you copy on phone or laptop — text from Chrome/apps and photos from the system clipboard. Browse from the Satchel orb (radial wheel) or Kula’s Home **Clipboard** panel. **Keep / Pin** for longer keep. Items older than 7 days drop unless kept.

## Phone UI (source of truth mock)

Interactive mock: [`docs/mocks/clipboard-bubble.html`](mocks/clipboard-bubble.html) (+ [`clipboard-wheel.js`](mocks/clipboard-wheel.js)).

**Phone UX (Satchel):** `ClipboardRing` is the radial wheel centered on the movable orb (`CaptureBubbleService`). Tap orb → open; drag orb → hub follows; long-press card → Copy / Keep in Capture / Delete. Photo tiles are portrait. Screenshots / image copies are saved as JPEG under app `clipboard-images/` (and mirrored to `.kula/clipboard-blobs/` when the vault is linked); the ring shows real thumbs.

**Radial wheel (not tiles around the orb):**
- Wheel center is **off-screen left**; only a gentle arc shows on the right (thumb side).
- Fixed-height cards (88px) along the arc; size does **not** mean recency.
- Drag rotates; older clips travel up through the focus line; inertia + snap.
- Outer dial with ticks + fixed accent pointer; scrub the thin right strip for fast scroll.
- Time pill while moving (“Today · 2:14 PM”).
- Tap = copy; long-press = Pin / Expand / Delete.
- Orange orb (bottom-right) toggles open/close; closed page stays clean.

### Tunable constants

| Name | Role |
|------|------|
| `R` | Wheel radius (`0.95 * H`) |
| `APEX_X` | Arc x at focus (`0.80 * W`) |
| `FOCUS_Y` | Focus line (`0.45 * H`) |
| `CARD_W` | Card width (`0.58 * W`) |
| `ITEM_H` | Card height (88) |
| `FRICTION` | Inertia friction (~0.95) |
| `RING_GAIN` | Scrub speed multiplier (6) |

## Phone: why a “clipboard keyboard”?

Android 10+ only lets the **default IME** read clipboard changes in the background. Satchel’s IME is that license. Settings → **Clipboard keyboard** → set as default.

Without it (updated 2026-12-27): copies **from the laptop** still land on the phone while Satchel is open or the floating bubble is on, because any app may write to the clipboard. Copies made **on the phone** in other apps are picked up and sent the next time Satchel comes to the front.

## How it travels (clipboard channel)

The clipboard is its own constant, fast lane. It is **not** part of vault sync: no vault file, no Yjs, no Syncthing.

- Every copy is one small AES-256-GCM message sent over a WebSocket on the Cloudflare relay (room `clip-ring`). The relay only sees ciphertext. It reuses the existing Live pairing (workspace id + key + relay), so there is nothing new to set up.
- Catch-up: the relay keeps an encrypted snapshot of the last 40 clips (`clip-ring-snap`) so a device that was offline fills in its history on reconnect. Catch-up never overwrites your live clipboard.
- Photos: compressed JPEG, encrypted, stored as a relay blob `clip-<hash>`; the message just points at it.
- **Auto-apply** (default on, per-device switch): a copy on the other device lands on this device's clipboard right away. Off = history only, tap to copy.
- Desktop: `electron/clipChannel.cjs` (protocol) + `electron/clipboardSync.cjs` (always-on watcher, IPC). Runs from app start, not only while the Clipboard panel is open. Same code on Windows and macOS. History is stored in the app data folder, not the vault.
- Phone: `clipboard/ClipChannel.kt`, held by `ClipLane` while the Satchel screen, the bubble or the clipboard keyboard is running. Reconnects on network change.
- Deleting a clip removes it on every device and from the snapshot (`gone` list, kept 7 days), so it does not come back on reconnect.
- The same connection carries the "cards changed" signal, see `card-sync.md`.
- Vault sync (Syncthing) and the online copy no longer carry the clipboard.
- Test: `node tests/clip-channel-tests.mjs` (two devices over a real local relay).

## Smoke

- [ ] Closed: Notes + composer only, no overlap
- [ ] Open: arc of cards, dial + pointer, no edge slicing
- [ ] Drag / scrub / keyboard move focus; time pill appears
- [ ] Tap copies; long-press sheet works
- [ ] Cross-device: phone copy → laptop clipboard within ~1s; laptop copy → phone clipboard
- [ ] Auto-apply off on one side: copies arrive in history only
- [ ] Airplane mode on phone, copy on laptop, reconnect → clip appears in phone history (not on its clipboard)
