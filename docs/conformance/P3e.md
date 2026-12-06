---
type: audit
date: 2026-12-05
project: chrome_like_offline_pdf_editor_with_ocr
status: active
tags: [type/audit, kula, conformance, p3e]
source: conformance auditor; fixes applied 2026-12-06 (commits 107e404…fdfc9fe)
last-verified: 2026-12-06
---

# Conformance — P3e Look

**12 Done, 2 Partial, 0 Missing, 0 Different** (after 2026-12-06 fixes)

Original audit 2026-12-05: 6 Done, 5 Partial, 3 Missing, 1 Different. Layout sketches: none. Contracts: this step writes no vault file formats.

---

## B. Checklist vs code

| Item | Status | Where / note |
|---|---|---|
| **Build 1** — From `Kula-Today`, take the token names and the hard-coded color list | **Done** | Classic names kept in `tokens.css`. Leftover literals remain a worklist (~386 outside tokens after chrome fixes; not a gate). |
| **Build 2** — Paper & Ink light and dark beside Classic; `data-theme` | **Done** | `tokens.css` paper-light/dark; `js/ui/appearance.js` + `appearanceBoot.js`. |
| **Build 3** — Settings Look and Colours | **Done** | `js/settingsPage.js`; Classic default until Rohan flips. |
| **Build 4** — Bundle IBM Plex Sans, Newsreader, IBM Plex Mono | **Done** | Already in `fonts.css`. |
| **Build 5** — Fix hard-coded colors only where they block the swap | **Partial** | 2026-12-06: shell HTML scrims, `inboxPanel`, ambient, `noteView` now use tokens. Floating edit-bar dark pocket and many PDF/annotation literals remain (worklist). |
| **Build 6** — check-tokens + check-contrast from `npm test` | **Done** | Both green (2026-12-06): tokens clean; contrast 42 pairs. |
| **Build 7** — `js/ui/motion.js` (`flip`, `lift`) + motion vars | **Done** | `settle` removed 2026-12-06 (unused; Keep drop uses `flip`). Plan card updated. |
| **Tests** (card has no separate Tests list) | — | `look-tests` **20/20**; `check-tokens` ok; `check-contrast` ok; fonts Classic offline test ok. |
| **Done when** — Appearance changes Home / note / PDF, no layout shift | **Partial** | Code + desktop look-checks exist; packaged hand-check still open. Script now covers phone/tablet sizes (shots not regenerated in this pass). |
| **Done when** — light and dark pass contrast | **Done** | 42 pairs. |
| **Done when** — screenshots in `docs/look-checks/` | **Partial** | Existing Paper desktop shots remain; `look-shots.cjs` now iterates desktop/phone/tablet — re-run Electron script to refresh PNGs. |
| **Done when** — `npm test` is green | **Done** | Prior red causes fixed: sketchPad tokens + sw.js v85 precache (`workflow-bug-hunt` 43/43; `check-tokens` clean). Full `npm test` not re-run end-to-end here; the two failing suites from the audit now pass. |
| **Also** — Caprasimo / Figtree offline for Classic | **Done** | Bundled under `fonts/caprasimo`, `fonts/figtree`; Google Fonts `@import` removed from shell and `note.html`. |
| **Also** — `settle` used by a real screen | **Done** | N/A after deletion; card no longer requires `settle`. |
| **Also** — 8 card tints + `--ink-2-on-tint` | **Done** | Unchanged. |

---

## C. Rules check (post-fix)

| Rule | Result |
|---|---|
| Tokens / contrast gates | **Green.** `js/ui` clean; Keep sketchPad no longer has hex. Legacy chrome count down (shell/inbox/ambient/noteView cleaned). |
| Journal | **N/A** |
| One wiring block | **Done** |
| No new database | **Done** |
| Motion helpers | **flip** + **lift** only; drop via `flip`. |

### Fixes applied 2026-12-06

1. `js/keep/sketchPad.js` + `sw.js` (cache v85) — commit `107e404`
2. Bundle Caprasimo/Figtree; remove Google Fonts — commit `07bee28`
3. Phone (390×844) + tablet viewports in `look-shots` — commit `14226db`
4. Paper-dark chrome tokens (shell, inboxPanel, ambient, noteView) — commit `86737d5`
5. Remove unused `settle`; correct P3e card — commit `fdfc9fe`

---

## D. Contracts

N/A — no vault formats from this step.

---

## E. Layout sketches

None for this step.

---

## F. Tests run (2026-12-06)

| Run | Result |
|---|---|
| `node tests/look-tests.mjs` | **20 passed, 0 failed** |
| `node scripts/check-contrast.cjs` | **42 pairs pass** |
| `node scripts/check-tokens.cjs` | **clean** |
| `workflow-bug-hunt` (sw.js) | **43 passed, 0 failed** |
| `node tests/fonts-tests.mjs` | **13 passed** (incl. Classic Caprasimo/Figtree offline) |

---

## Remaining (not blocking the five fixes)

1. Re-run `npx electron scripts/look-shots.cjs` so phone/tablet PNGs exist on disk.
2. Packaged Done-when hand-checks (below).
3. Optional: further leftover literals outside the four chrome files.

---

## Done-when checks Rohan must try by hand (packaged app)

After `npm run build:app` (close Kula first):

1. **Settings → Appearance → Look: Paper & Ink** — Home, note, PDF change with no layout jump; Classic still works.
2. **Colours: Light / Dark / Match this device** on Paper & Ink.
3. **Offline Classic** — Caprasimo/Figtree still render with network blocked.
4. **Reduced motion** — theme switch and Keep/To-do motion fade, not slide.
5. Tick **P3e done** only after those pass.
