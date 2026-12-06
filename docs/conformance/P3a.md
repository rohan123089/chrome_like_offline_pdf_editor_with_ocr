# P3a Add and Inbox — conformance audit

Date: 2026-12-05 (audit). Fixes applied 2026-12-06 (commits below). Sources: [[Kula-Implementation-Plan]] P3a card + Contracts/Rules/Look/Release gates, Master locks 26–32, [[Kula-Today]], sketches via [[Kula-Mockups]] (layout only).

**Summary after fixes: 28 Done, 2 Partial, 3 Missing, 1 Different** (was 22 Done, 8 Partial, 3 Missing, 6 Different)

---

## Fixes landed 2026-12-06

| # | Fix | Commit |
|---|---|---|
| 1 | Triage edits journal with human/inbox actor + `reason` (e.g. `inbox triage: keep it`) via `vaultOps` → `writeTextFile` | **`07bee28`** (same commit also bundled Caprasimo/Figtree offline fonts — scooped while staged) |
| 2 | Keep it moves `Inbox/_attachments/…` → `Keep/_attachments/…` and rewrites paths | **`4d42b9e`** |
| 3 | Keep cards drop `tags: [type/capture]`; `rank` quoted | **`9aecee1`** |
| 4 | `parseHints` wraps shared `parseQuickAdd` (Inbox-only extras as thin wrapper; `js/todo/` untouched) | **`00172c3`** |
| 5 | Capture contract documents `add-panel`; test in `capture-format-tests.mjs` | earlier + vault [[Capture]] / Implementation Plan |
| 6 | `parseHints`: `lists` required; URL `/fri` not a day; mid-string `jan 3` / `12 dec` via `parseWhen`; `#list` → `listId` only with live lists; other `#tags` in `labels[]` and kept in title | **this commit** |

---

## Checklist (B)

| # | Item | Status | Evidence |
|---|---|---|---|
| B1 | **Add box:** kind guessed (URL → link, `- [ ]` → list, else note) | Done | `js/capture/captureFormat.js` `guessKind`; shown in `quickCapture.js` `renderGuess` |
| B1b | Day words and `#labels` read as you type | Done | `parseHints` wraps `parseQuickAdd`/`parseWhen`; `lists` required; UI in `quickCapture.js` |
| B1c | Optional "why keep this" line | Done | `quickCapture.js` `whyInput` |
| B1d | Labels field | Done | `quickCapture.js` `labelsInput` + `labelsFrom` |
| B1e | Writes `Inbox/YYYY-MM-DD-HHmm-slug.md` with Capture frontmatter, journaled create | Done | `source: add-panel` now on [[Capture]] contract; `writeNewRootFile` journaled |
| B2 | **Link preview:** fetch once through single logged network fn | Done | `net.js` / `linkPreview.js` / `linkFetch` |
| B2b | Store title, description, picture; Keep it relocates picture | Done | `fillPreview` + `keepIt` attachment move (`previewAttachmentRels` / `rewriteInboxAttachmentsToKeep`) |
| B2c | Failed/timeout fetch still yields a non-empty card | Done | tests in `inbox-tests.mjs` |
| B2d | Inbox offers "Fill in previews" for misses | Done | `inboxScreen.js` |
| B3 | **Triage screen** three panes | Done | `inboxScreen.js` |
| B3k | Keys **K N T F X**, arrows, **Z** | Done | `inboxScreen.js` `onKey` |
| B3keep | *Keep it* → Keep card fields | Done | `keepCardText`: keep/color/rank quoted/labels; tags dropped |
| B3note | *Add to a note* + link back | Done | `addToNote` |
| B3todo | *Make to-dos* with backlink | Done | `todoLinesFor` uses cleaned `parseHints` title |
| B3file | *File in a folder* | Done | `fileInFolder` |
| B3throw | *Throw away* → quarantine | Done | `throwAway` → `_Quarantine/Inbox/` |
| B3trail | `routed:` `{ to, as, ts, by }` | Done | `appendRouted` |
| B3a | Browse folder / triage default | Done | `homeController.js` |
| B4 | "waiting N days" after 7 | Done | `trail.js` `waitingLabel` |
| B5 | Claude slot; no auto-filing | Done | disabled Suggest places |
| B6 | Phone half = contract only | Done | Satchel P3d |
| T1–T4 | Unit tests named in the card | Done | inbox / inbox-move / inbox-electron / capture-format / preview fixtures |
| D20 | 20 captures in a row save | Missing | packaged hand-check |
| D10 | 10 keyboard triages under 2 min | Missing | packaged hand-check |
| Dtrail | each has a trail | Done | unit |
| Dundo | Undo works | Partial | Z undo + journaled edits with reason; packaged History still hand-check |
| Dkeep | Keep it shows in `Keep/` | Done | unit |
| DR2 | R2 Front door | Missing | release gate |

---

## C — Rules (re-check after fixes)

| Rule | Finding |
|---|---|
| Journal actor + reason | **Done for triage edits.** `vaultOps.writeText` passes `reason` / `client: "inbox"`; `writeTextFile` journals them. Test: `vault-write-tests` "Inbox triage edit…". Moves already had reason. |
| Tokens / motion | Unchanged; P3e owns sketchPad/`sw.js` gate failures — not touched. |
| Shared parser | **Done.** Inbox `parseHints` wraps `parseQuickAdd`/`parseWhen`; `lists` is required (`[]` ok); no day-logic fork. `js/todo/` not edited in this pass. |
| Dead `inboxPanel.js` | Still orphaned (Recycle Bin). Not in this fix list. |
| Palette "delete" wording | Still stale. Not in this fix list. |

---

## D — Contracts (re-check)

| Area | Verdict after fixes |
|---|---|
| `source: add-panel` | **match** — documented on [[Capture]] and Implementation Plan Contracts |
| Keep `tags` | **match** — dropped on Keep it |
| Keep `rank: "…"` | **match** — quoted |
| Keep preview `image` under `Keep/_attachments/` | **match** after Keep it |
| Leftover `privacy` / `date` on Keep cards | still present (not requested in this fix pass) — minor Different |
| To-do lines strip day words | **match** via shared parser title |

---

## E — Sketches

Unchanged from audit: desktop Add lacks segmented To-do/Note/Link control; Inbox lacks center preview image and rich Claude Accept card; phone sheets are P3d. Not in this fix pass.

---

## F — Tests (after fixes)

| Suite | Result |
|---|---|
| `node tests/inbox-tests.mjs` | **32 passed, 0 failed** (URL `/fri`; `jan 3` / `12 dec`; required `lists`; `#short-term` + `labels[]` + title) |
| `node tests/inbox-move-tests.mjs` | **3 passed, 0 failed** |
| `node tests/vault-write-tests.mjs` | **11 passed** (includes triage reason) |
| `node tests/capture-format-tests.mjs` | asserts include **add-panel** source |
| `npm test` sketchPad / sw.js | **not re-run / not fixed** (P3e owns) |

### `parseHints` call sites (every one)

| File | Site | `lists` passed? |
|---|---|---|
| `js/capture/captureFormat.js` | definition | required arg |
| `js/capture/quickCapture.js` | `suggestDest` | `todoLists.lists` |
| `js/capture/quickCapture.js` | hint chip render | `todoLists.lists` |
| `js/capture/quickCapture.js` | `labelsFrom` | `todoLists.lists` |
| `js/inbox/actions.js` | `todoLinesFor` | `lists` option (default `[]`) |
| `tests/inbox-tests.mjs` | unit tests | `NO_LISTS` / `STARTER_LISTS` |

No other production call sites.

---

## Remaining smallest fixes (not done here)

1. Drop leftover `privacy` (and optionally `date`) on Keep cards if Contracts should be exact — extend Keep-it test.
2. Remove dead `js/capture/inboxPanel.js` after Rohan's OK.
3. Palette label: stop saying "delete".
4. Show stored preview image in triage detail pane.
5. Packaged Done-when / R2 hand checks.

---

## Done-when checks Rohan must try by hand (packaged app)

Close Kula, rebuild (`npm run build:app`), then in `dist/win-unpacked/Kula.exe`:

1. **20 captures in a row** from the Add box; all under `Inbox/` with `status: new` and `source: add-panel`.
2. **10 triages with keyboard only** under **2 minutes**; each gains `routed:`.
3. **Z Undo** + History shows reasons like `inbox triage: keep it`.
4. **Keep it** on a link with a preview picture → card in `Keep/`, picture under `Keep/_attachments/`, offline preview still works.
5. **Throw away** → `_Quarantine/Inbox/`; **Browse folder** still works.
6. Tick **R2** only after the above.
