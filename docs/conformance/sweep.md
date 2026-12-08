---
type: audit
date: 2026-12-06
project: chrome_like_offline_pdf_editor_with_ocr
status: active
tags: [type/audit, kula, conformance, sweep]
source: conformance auditor (read-only); Kula-Implementation-Plan Rules / Contracts / Release gates; base commit 8095d85
last-verified: 2026-12-06
---

# Conformance sweep (whole repo)

Read-only audit. No code changed. Scope: plan Rules 1–14, Contracts, Release gates, against the tree at `claude/kula-daily-use-2026-11` (includes merges of A1–A5; Satchel lives in worktree `C:\KulaAgents\wt-a6-satchel`, not in this repo’s `satchel/`). Prior step audits: `docs/conformance/P3a.md`, `P3b.md`, `P3e.md`.

Findings ordered by risk. **Data loss and bypassed journal first.**

---

## Critical — data loss / bypassed journal

### C1. Satchel vault writes never journal (actor `satchel` missing entirely)

**Where:** `C:\KulaAgents\wt-a6-satchel\satchel` — `SafeEdit.kt` + `SatchelViewModel.kt` + `VaultAccess.kt`; capture create via `CaptureFormat` / share / +.

**What:** Tick to-do, pin/color/label Keep cards, Inbox Keep-it / Throw away, and new Inbox captures write files through SAF with a conflict check only. No `.journal` append, no actor `satchel`, no reason, no Undo.

**Rule:** Rule 3 (one write path; actors include `satchel`).

**Risk:** Phone edits are invisible to History/Undo; a desktop Undo of an overlapping batch can fight Satchel; R4 “tick on phone appears on desktop” works as file sync, not as journaled truth.

### C2. Inbox triage `reason` is dropped before the journal

**Where:** `js/inbox/actions.js` passes `{ reason }` into `ops.writeText` / `ops.createFile`; `js/inbox/vaultOps.js` signatures are `writeText(rel, text)` and `createFile(rel, text)` — third arg ignored. Downstream `electron/textFiles.cjs` `writeTextFile` and `electron/main.cjs` `write-new-file-in-folder` call `journalVaultWrite` **without** `reason`.

**What:** Moves/quarantine via `inbox-move-entries` *do* store reason. Edits that rewrite the capture trail, append to a note, or create `Todo/….md` are journaled as actor `human` / tool `note_editor` or `home_new_note` with **empty reason**.

**Rule:** Rule 3 (actor **and** reason).

**Risk:** History cannot tell “Inbox: Keep it” from a normal note save; Undo still works on blobs, but the audit trail is wrong.

### C3. Folder-app / Understory bridge writes vault files with no journal

**Where:** `electron/folderApps.cjs` op `"write"` (~311): `writeFile` into the space folder (`state.json`, etc.). Injected `window.kulaBridge.write`. Plan Log already noted “Journal wrap for bridge writes still open” (2026-11-30).

**Rule:** Rule 3.

**Risk:** Understory / space-app state changes are not undoable and leave no History line.

### C4. Quarantine purge hard-deletes vault files after 30 days

**Where:** `electron/quarantinePurge.cjs` `purgeQuarantine` → `fs.unlink` under `_Quarantine/` only. No journal line for the purge itself (blob history of earlier quarantine/edit remains).

**Note:** Plan allows quarantine then purge; this is intentional lifetime, not a silent trash. Listed because it is the only automated **delete** of vault bytes.

**Risk:** After 30 days, Throw away is irreversible even via Undo of the quarantine move if blobs alone are insufficient for that path’s restore story — verify Undo of quarantine still works *before* purge; after purge the file is gone.

### C5. Move/archive can succeed while journal append is swallowed

**Where:**

- `electron/homeFileOps.cjs` `inboxMoveEntries`: outer `try/catch` sets `batchId = ""` on any journal failure; move already happened.
- `js/keep/keepHost.cjs` `keep-archive`: `rename` then `journal.append` in `catch { /* history must not block the move */ }`.

**Rule:** Rule 3; Rule 7 (nothing fails silently for sync/backup-class problems — History gap is silent).

**Risk:** File moved; History/Undo may never see it.

### C6. Fallback unjournaled Inbox move

**Where:** `js/inbox/vaultOps.js` — if `inboxMoveEntries` IPC missing, uses `moveRootEntries` (Home move) with **no** journal.

**Risk:** Older packaged builds / incomplete preload → triage Keep/File/Throw with no History.

### C7. Home file ops move/rename/trash journal — **closed 2026-12-07**

**Where:** `electron/homeFileOps.cjs` — `moveEntries`, `renameEntry`, `trashEntries` call `journalHomeBatch` (vault with `.obsidian`). Duplicate / makeFolder still unjournaled (create-only).

**What:** Ordinary Home drag-drop / rename / Recycle Bin now stamp History. Trash stamps delete (Recycle Bin not undone by journalUndo). Move/rename undo via batch when journal present.

**Risk:** Dual move paths — Inbox triage journals; general Home moves do not. Undo/History blind for everyday filing outside Inbox/Keep quarantine.

### C8. Other unjournaled vault (or vault-adjacent) writes

| Path | What |
|---|---|
| `electron/main.cjs` `write-new-file-in-folder` **PDF branch** | New `.pdf` under pinned folder (`wx`) — `.md` journals, PDF does not → capture+PDF sidecar half-journaled |
| `electron/noteFiles.cjs` `writeBesidePdf` | `.md` / `.png` next to open PDF (may be inside vault) |
| `electron/linkIdentity.cjs` `ensureNoteId` | Inserts `id:` frontmatter into existing `.md` |
| `electron/mcpFiles.cjs` `saveAttachment` | PNG beside note (`wx`) |
| `js/keep/keepHost.cjs` `keep-save-image` / `keep-attach` / import attachment `copyFile` | `Keep/_attachments/…` (cards journaled; binaries not) |
| `electron/homeFileOps.cjs` `saveInboxAttachment` | `Inbox/_attachments/…` (documented as cache) |
| `electron/importBundle.cjs` `extractBundle` | Full tree if dest is vault |
| Satchel `OfflineQueue.kt` `flush` | Staged Inbox captures (device → vault; still no journal) |

---

## High — journal incomplete (uses wrapper, missing actor/reason contract)

Fuller path inventory from the vault-write pass (2026-12-06). **Almost all human UI and MCP note writes journal without `reason`.** Exceptions with reason: Inbox/Keep quarantine moves when callers pass it; Keep import (`"Google Keep import"`); cloud apply (`cloud-proposal-{id}`).

| Writer | Path | Journal? | Actor | Reason |
|---|---|---|---|---|
| Note editor / Inbox edits / `space.md` | `electron/textFiles.cjs` `writeTextFile` → `journalVaultWrite` | Yes | `{ kind: "human", client: "app-ui" }` | **Missing** (IPC has no reason param; Inbox adapter drops it — C2) |
| New `.md` create (Add box, Inbox createFile, to-do→Inbox) | `electron/main.cjs` `write-new-file-in-folder` | Yes (md only) | human / `home_new_note` | **Missing** |
| New `.pdf` create (same IPC) | same | **No** — C8 | — | — |
| To-do tick / lists / add | `electron/todoHost.cjs` → `mcpFiles` `mdEdit` / `mdBatch` / `updateNote` | Yes | `"human"` | **Missing** |
| Keep card edits | `js/keep/keepHost.cjs` `keep-write` → `mdBatch` → `commitPlan` | Yes | `"human"` / tool `keep_card` | **Missing** |
| Keep archive move | `keep-archive` rename + `journal.append` | Partial (C5) | human / app-ui | **Missing** |
| Keep Takeout import (cards) | `keep-import-apply` → `journalVaultWrite` | Yes | `"import"` | `"Google Keep import"` ✓ |
| Keep / Inbox attachments, sketches | see C8 | **No** | — | — |
| Inbox move / quarantine | `inboxMoveEntries` | Yes (metadata; no before/after blobs) | `humanActor("inbox")` | Optional; set from `actions.js` / Keep delete ✓ when passed |
| Cloud apply | `electron/cloudVault/apply.cjs` | Yes | `claude-cloud` | `cloud-proposal-<id>` ✓ |
| MCP note / batch / rename / quarantine | `electron/mcpFiles.cjs` `commitPlan` etc. | Yes | `actorOf(conn)` / caller | **Missing** on journal line |
| Approval apply | `electron/approvalApply.cjs` | Yes | item actor / agent | **Missing** |
| Journal undo restore | `electron/journalUndo.cjs` `undoBatch` | Yes (`op: restore`) | resolve actor | **Missing** |
| Study note | `electron/studyFiles.cjs` | Yes | human / study | **Missing** |
| Recorder transcripts | `electron/transcriptFiles.cjs` | Yes (throttled) | recorder | **Missing** |
| Link rewrite / fix broken | `linkRewrite.cjs`, `brokenLinks.cjs` | Yes | human / tool | **Missing** |
| Rules propose/status | `electron/rulesStore.cjs` | Yes | proposer | **Missing** on journal (approval inbox may hold why) |
| Binary / sheet save-as | `electron/binaryWrite.cjs` | Yes (kind `file`) | human | **Missing** |
| Home move/rename/trash | see C7 | **Yes** (2026-12-07) | human / home | delete stamp; undo for move/rename |
| Satchel / `kulaBridge` | C1 / C3 | **No** | — | — |

---

## High — second definitions of Contracts (Rule 2 / Contracts)

Plan: **Do not invent a variant.** Canonical writers: `captureFormat.js` + `frontmatter.js` / `cardModel.js` / `todoModel.js`. Shared fixtures dir `tests/fixtures/contracts/` is **missing** (plan Log claimed it for Satchel; only `keep-takeout/` + preview fixtures exist in-repo).

| Contract | Canonical | Second (and further) definitions | Divergence |
|---|---|---|---|
| Inbox capture | `captureNoteText` / `parseCaptureItem` (default `source: "quick-panel"`) | Producers: Add box `add-panel`/`voice`; to-do panel `todo-panel` + **`kind: "task"`**; Satchel `CaptureFormat.kt` (`satchel` + **device tag in filename**); `scripts/inbox-shots.cjs` `cap()` inline template; Satchel `Frontmatter.kt` (scalar-only, weaker `routed:` parity) | API default `quick-panel` never used by live Add box; path shape differs phone vs desktop |
| Keep card | `cardModel.newCardText` / `parseCard` | `inbox/actions.js` `keepCardText` (in-place FM patch); wall `store` (`source: "desktop"`); Takeout `mapNote` + `extra`/`imported_from`; Satchel `KeepFormat.keepCardFromCapture`; `wallStyle.js` is **`type: keep-page`** (different) | Keep-it **leaves capture leftovers** (`tags: [type/capture]`, privacy, preview fields); `rank` often unquoted vs contract example |
| To-do line | `newTaskLine` / `parseTaskText` / tick helpers | `todoLinesFor` (no `newTaskLine`; backlink + day + tags + `[list::]` only; day words can remain in title); Takeout `[list::]` regex; `todoHost` BOX regex + `type: todo` wrapper; Satchel tick-only; MCP flat open boxes | Add UI omits `[at::]`/`[cal::]`/priority; **two day parsers:** `parseHints` vs `parseWhen`/`parseQuickAdd` |
| To-do lists | `parseListsNote` / `serializeListsNote` | `inboxScreen.parseTodoLists`; `keep/import/todoLists.js`; Satchel `TodoFormat.parseListsNote`; `todoHost` type-gate regex; shot-script hard-coded bodies | Thin parsers drop `color` / block YAML / `default-list`. **`quickCapture` correctly uses canonical `parseListsNote`.** |

---

## Medium — tokens (Rule 5 / Look gate)

`node scripts/check-tokens.cjs` **fails** (exit 1):

| File | Hits |
|---|---|
| `js/keep/sketchPad.js` | 5 hex fallbacks: `#ffffff`, `#000000`, `#c0392b`, `#5a7a4a`, `#777777` |

`NEW_FOLDERS` in `scripts/check-tokens.cjs`: `js/ui`, `js/inbox`, `js/keep`, `js/satchel`, `js/calendar`, `js/todo`. **`js/capture` is omitted** but is P3a feature code and is dirty:

| File | Violations |
|---|---|
| `js/capture/inboxPanel.js` | Worst: `rgba(…)`, `#fff`/`#ddd`/`#ccc`/`#b3261e`/`#2563eb`, `border-radius:14px/10px/8px`, hex var fallbacks. Legacy panel; `openInboxPanel` has **no app importers** but still in `sw.js` |
| `js/capture/quickCapture.js` | Colours/fonts mostly tokens; still raw layout `px` and voice `setInterval(..., 500)` (ms) |

Other `js/capture/*` logic files: no inline CSS hits. `js/inbox`, `js/todo`, `js/ui`: clean under the gate.

---

## Medium — honest states (Rule 7)

Prior step audits `P3a.md` / `P3b.md` / `P3e.md` rechecked 2026-12-06; state findings below still match code. No `P3c.md` yet — Keep wall audited here.

| Screen | Empty | Loading | Error |
|---|---|---|---|
| Inbox triage (`inboxScreen.js`) | Yes — `"Inbox is clear. Add something with Ctrl+Shift+C."` / `"Nothing here. Try All."` / `"Nothing sorted yet."` / `"Pick a capture…"` | Yes — `"Reading your captures…"` / `"Reading…"` | Yes — `"Couldn't read this one."` / `"That didn't work, and nothing was changed."` / `"Couldn't undo that."` (no global busy banner while `state.busy`) |
| Add box (`quickCapture.js`) | Partial — no empty *screen*; save refusal `"Add a link, some text, or a file first."` | Yes — `"Saving…"` / `"Writing it down…"` / mic start | Yes — hint + `"Couldn't add."` / vault-pin copy / partial multi-dest `"couldn't make a Keep card (…)"` |
| Legacy Inbox folder panel (`inboxPanel.js`) | Yes | Weak | Row errors |
| To-do (`todoPanel.js`) | Yes — `"Nothing here."` / mine / filter empties | Yes — `"Looking through your notes…"` | Yes — `"Couldn't read your notes."` + **Try again**; lists fallback toast |
| Keep wall (`wall.js` / `index.js`) | Yes — wall / archive / trash / label / search empties with bold titles | **Missing** in-wall loading (awaits `store.load` before mount; no spinner on refresh) | Partial — `say("Could not …")` toasts; pre-open `status(…)`; **no** full-pane error + retry |
| Keep card editor | N/A (item empty validation copy only) | Weak — debounced save, no “Saving…” | Yes — pin/tick/labels/colour/archive/trash |
| Keep import panel | Yes — no JSON notes found; Empty (skipped) | Yes — `"Reading the export…"` / `"Bringing in N notes…"` | Yes — folder open/read; apply stop; **Could not undo** |
| Sketch pad | N/A | `busy` | `"Could not keep the sketch."` |
| Appearance (Settings) | N/A (sync selects) | N/A | N/A |
| Satchel Keep / To-do / Inbox / Read | Yes — `"No Keep cards yet"` / `"Nothing open in Todo/"` / `"Inbox is clear"` / `"Nothing in Saved/ yet"`; no-vault pick pane | Yes — spinner only (no text) | **Missing** in `PaneState` — snackbar `vm.message` only (`"Changed on another device"`, …) |
| Satchel Reader / Plus / Share | Partial | Partial | Partial (message bus); share title **Keep something** |

**Screens called out for missing a required state:** Keep wall (loading + pane error), Satchel panes (dedicated error), Add box (no true empty state — acceptable as dialog).

---

## Medium — keyboard (Rule 13)

| Surface | Keyboard-covered | Not reachable / incomplete from keyboard alone |
|---|---|---|
| Inbox triage | K N T F X, ↑↓, Z, Esc; picker Enter/arrows when open | Filter chips; **Browse folder** / **Add** / **Close** / **Fill in previews** (Tab+activate only); backdrop close pointer-only |
| Add box | Enter capture, Shift+Enter, Esc; Ctrl+Shift+C; seeded Ctrl+Shift+Space opens capture+voice | **Dest chips** (Inbox/To-do/Keep/Note); in-panel **Speak** / **Recorder** / **Attach file**; file drop |
| To-do | ↑↓, Space (parent tick), D, S, O, U, A, `/`, Esc, Tab trap **once open** | **`installTodoShortcut` imported in `js/app.js` but never called** → Ctrl+J dead in packaged shell (UI still advertises it). Left rail / Where-it-lives / list reorder Up·Down / Show more / folded sections / **step ticks** click-only |
| Keep wall | ↑↓←→, Alt+arrows reorder, Enter/Space open, Home/End, Esc | Label/Archive/Trash/page **rail** (click/drag only); Style panel; compose icons (list/link/photo/file/sketch/mic); Alt+arrows do **not** file onto labels |
| Keep card editor | Esc = Done; Tab; Enter on label/item inputs | Pin / colour swatches / Archive / Trash — no single-key shortcuts (focusable via Tab) |
| Keep import | Esc closes | Pick folder / trial / import / Back / per-list `<select>`s — pointer-first |
| Appearance | Native `<select>` keys | — |
| Satchel | Touch-first; no hardware keyboard map | Bottom nav, pin/colour, Inbox Keep it / Throw away, Plus kinds, share dest chips |

---

## Medium — debt since `8095d85` (TODO / FIXME / stub / empty catch / commented-out)

Range checked: `8095d85`…`HEAD` (`e868c4f`).

- **`TODO` / `FIXME`:** none in added lines.
- **UI `placeholder=`:** 18 added (Add box, Inbox, Keep, To-do, Settings) — hints, not stubs.
- **Code stubs:** none. Test/script “stub electronAPI” wording only (`scripts/inbox-shots.cjs`, `tests/inbox-electron-tests.mjs`).
- **Honest disabled UI:** Inbox “Suggest places” (`data-slot="claude-suggestions"`).
- **Dead parallel UI:** `js/capture/inboxPanel.js` still shipped; no app importer for `openInboxPanel`.
- **Fully silent `catch {}`:** 2 in `js/settingsPage.js` (cloud vault suggestions/folders cache). Many more swallow with comments or return fallbacks (capture/inbox/keep/todo).
- **Commented-out dead implementations:** none dominant; new-file headers dominate comment diffs.
- **Wiring gap:** `installTodoShortcut` imported, never called (Ctrl+J).

---

## Medium — `sw.js` precache (P0.4 / packaged offline shell)

`CACHE_NAME = pdf-editor-shell-v84`. Compared every `js/{capture,inbox,keep,todo,ui}/**/*.{js,mjs,cjs}` to `SHELL_URLS`:

| Module | Precached? | Notes |
|---|---|---|
| Most capture / inbox / todo / ui / keep wall | Yes | Added in A2/A3/A4/A5 merges |
| `js/keep/sketchPad.js` | **Missing** | Imported by `wall.js` |
| `js/keep/sketchModel.js` | **Missing** | Imported by `sketchPad.js` |
| `js/keep/wallStyle.js` | **Missing** | Imported by `wall.js` + `store.js` |
| `js/keep/keepHost.cjs` | N/A | Main-process only; correctly not in SW |

P3e conformance already recorded `workflow-bug-hunt` failing on these three. Runtime may still fetch them (network-or-cache strategy), but install-time `cache.addAll` does not pin them → offline / first-paint gap for Sketch and Style.

---

## Lower — look / motion / release gate echoes

- `settle()` in `js/ui/motion.js` unused outside tests (P3e); Keep drop uses `flip` + transform clear.
- Classic fonts still Google `@import` (Caprasimo/Figtree) — offline Classic fallback.
- Token gate red blocks “npm test green” / R1 packaging narrative until sketchPad hex fixed or exempted with a dated plan Log.
- Release gates R1–R6 remain unticked; this sweep does not re-run packaged hand checks.

---

## Checklist map (auditor items → sections)

1. Hex / fonts / px radii / ms in new folders → **Medium — tokens**
2. Vault writers + journal / actor / reason → **Critical C1–C6** + **High — journal table**
3. TODO / FIXME / placeholder / stub / empty catch since `8095d85` → **Medium — debt**
4. Screens missing empty / loading / error → **Medium — honest states**
5. New-screen actions not keyboard-reachable → **Medium — keyboard**
6. Second definitions of capture / Keep / to-do / lists → **High — Contracts**
7. `sw.js` precache of new modules → **Medium — sw.js**

---

## Out of scope / not fixed

No remediations applied. Integrator should treat **C1–C8** (esp. Satchel, reason drop, Home vs Inbox dual moves, half-journaled PDF sidecars) as first fix queue before relying on R1/R2 Undo stories.
