# Shared clipboard (phone ↔ laptop)

Updated 2026-12-06.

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

## Desktop (Kula)

- Home rail → **Clipboard**
- Electron polls Windows clipboard while open (text + screenshot/image via `clipboard.readImage`); Live room `.kula/shared-clipboard.md`
- Image blobs under `{vault}/.kula/clipboard-blobs/`

## Sync

- Personal Live on `{vault}/.kula/shared-clipboard.md`
- Image blobs under `{vault}/.kula/clipboard-blobs/`

## Smoke

- [ ] Closed: Notes + composer only, no overlap
- [ ] Open: arc of cards, dial + pointer, no edge slicing
- [ ] Drag / scrub / keyboard move focus; time pill appears
- [ ] Tap copies; long-press sheet works
- [ ] Cross-device: phone copy → Kula panel; laptop copy → phone history
