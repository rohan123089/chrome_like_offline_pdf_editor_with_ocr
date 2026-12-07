# Kula reset state

Date: 2026-12-06 · Read-only snapshot · Working branch: `claude/kula-daily-use-2026-11` @ `7d5bde1` · `main` @ `757ba83` (2026-11-17)

---

## 1. Branches and worktrees

### Branches (vs `main`)

| Branch | Tip | Date | Subject | Ahead | Behind | Merged into `main`? |
|---|---|---|---|---:|---:|---|
| `main` | `757ba83` | 2026-11-17 | Home file-ops e2e: don't require homeSource… | 0 | 0 | yes |
| `claude/kula-daily-use-2026-11` | `7d5bde1` | 2026-12-06 | Require live lists for parseHints… | 46 | 0 | no |
| `agent/a1-online-copy` | `8095d85` | 2026-12-04 | Journal: optional reason on recordWrite… | 13 | 0 | no |
| `agent/a2-look` | `d2a5bf5` | 2026-12-04 | P3e Look: Paper & Ink tokens… | 12 | 0 | no |
| `agent/a3-inbox` | `27e5fa8` | 2026-12-04 | Inbox: 30-day quarantine purge… | 21 | 0 | no |
| `agent/a4-todo` | `a9cb0c5` | 2026-12-04 | P3b To-do: lists, steps… | 18 | 0 | no |
| `agent/a5-keep` | `cb1c600` | 2026-12-04 | Keep notes: integrator items… | 20 | 0 | no |
| `agent/a6-satchel` | `e868c4f` | 2026-12-05 | Keep wall sketch pad… | 31 | 0 | no |
| `agent/a7-calendar` | `e868c4f` | 2026-12-05 | Keep wall sketch pad… (same tip as a6) | 31 | 0 | no |

Notes: every `agent/*` tip is already an ancestor of daily-use (0 commits unique vs daily). Local daily is **15 commits ahead** of `origin/claude/kula-daily-use-2026-11` (remote tip `e868c4f`).

### Worktrees

| Path | Branch / HEAD | Inside vault/repo (not under `C:\KulaAgents\`)? | Dirty count | First paths (≤10) |
|---|---|---|---:|---|
| `…\chrome_like_offline_pdf_editor_with_ocr\chrome_like_offline_pdf_editor_with_ocr` | `claude/kula-daily-use-2026-11` | yes (main checkout) | 3 | `M docs/conformance/P3a.md`; `?? docs/conformance/P3b.md`; `?? docs/conformance/sweep.md` |
| `C:\KulaAgents\wt-a3-inbox` | `agent/a3-inbox` | no | 0 | — |
| `C:\KulaAgents\wt-a4-todo` | `agent/a4-todo` | no | 0 | — |
| `C:\KulaAgents\wt-a5-keep` | `agent/a5-keep` | no | 0 | — |
| `C:\KulaAgents\wt-a6-satchel` | `agent/a6-satchel` | no | 12 | `M .github/workflows/build-tablet-apk.yml`; `M tablet/…/AndroidManifest.xml`; `M tests/run-all.cjs`; `?? icons/satchel-icon.png`; `?? satchel/`; `?? tablet/…/mipmap-*` (5); `?? tests/fixtures/contracts/`; `?? tests/satchel-contract-fixtures-tests.mjs` |
| `C:\KulaAgents\wt-a7-calendar` | `agent/a7-calendar` | no | 0 | — |
| `…\AppData\Local\Temp\claude\…\scratchpad\mainwt` | detached `eb6f87a` | no (Temp) | 0 | — |
| `…\Projects\chrome_like_offline_pdf_editor_with_ocr\wt-a1-online-copy` | `agent/a1-online-copy` | **FLAG: under project folder** | 0 | — |
| `…\Projects\chrome_like_offline_pdf_editor_with_ocr\wt-a2-look` | `agent/a2-look` | **FLAG: under project folder** | 0 | — |

---

## 2. What is actually on `main`

| Step | Status | Evidence |
|---|---|---|
| P0.1 Audit | on a branch only | Vault `Projects/Kula-Today.md` exists (date 2026-12-04). Repo `docs/kula-status.md` on daily, **not** on `main`. |
| P0.2 Packaged verify | can't tell / partial | Plan checkboxes mixed (`build:app` / Map / rebuild ticked; drawer/tabs/S2/S3/Door C still open). No fresh packaged pass logged today. |
| P0.3 Online copy | on a branch only | `electron/cloudVault/*`, `docs/online-copy-clean-install.md` on daily; **absent on `main`**. Plan items for clean-install / Worker redeploy / push still open. |
| P0.4 Housekeeping | on a branch only / partial | Mockups sit beside inner repo (`…\chrome_like_…\Kula-Mockups-2026-12-03`) — plan marks moved. Worktrees `wt-a1`/`wt-a2` still under project folder. Root `homeController.js` + `preload.cjs` still present (tracked on daily). |
| P1 Vault ops | merged on main | Plan all `[x]` (2026-11-27). `electron/mcpFiles.cjs` on `main` with move/rename/quarantine paths. |
| P2 AI surface | not started | Plan items all unchecked (dock / Ask / rules-on-write / privacy). MCP shell files exist on `main`; card work not done. |
| P3e Look | on a branch only | `js/ui/appearance.js`, `motion.js`, `scripts/check-tokens.cjs` on daily; merge `2611a83`. Absent on `main`. |
| P3a Add/Inbox | on a branch only | `js/capture/quickCapture.js`, `js/inbox/inboxScreen.js`; merge `685808c`. Absent on `main`. |
| P3b To-do | on a branch only | `js/todo/todoPanel.js`; merge `f72a43d`. Absent on `main`. |
| P3c Keep | on a branch only | `js/keep/wall.js`; merge `8b6f26b`. Absent on `main`. |
| P3d Satchel | on a branch only (uncommitted) | App tree at `C:\KulaAgents\wt-a6-satchel\satchel\` (**untracked**). Not in daily git tree; not on `main`. |
| P3f Calendar | not started | `agent/a7-calendar` tip = `e868c4f` (Keep merge); no calendar module found on daily. |

### A6 Satchel

| Question | Fact |
|---|---|
| Exists? | yes |
| Where? | `C:\KulaAgents\wt-a6-satchel\satchel\` (+ untracked `icons/satchel-icon.png`) |
| Builds? | unknown (no `.apk`/`.aab` found; `build/` dirs present; gradle not run this pass). README documents `./gradlew.bat :app:assembleDebug`. |

---

## 3. Tests and build

| Check | Result |
|---|---|
| `npm test` | **exit 0**. Node: 108 suites marked ok. Browser: **174 passed / 0 failed** (13 suites). |
| Failing assertion inside a “ok” suite | `nook-bundle`: `✖ mdToSimplifiedHtml keeps headings bold lists tables…: table` — suite still printed `✔ nook-bundle: ok` and `0 passed, 0 failed of 0` (harness undercount). |
| Harness “0 of 0” suites | `todo`, `nook-bundle`, `capture-format`, `inbox-seen` (known P0.4 bug; tests still print ✔ lines). |
| `node scripts/check-tokens.cjs` | **pass** — clean (`js/ui`, `js/inbox`, `js/keep`, `js/todo`); 386 old-screen literals (worklist, not a gate). |
| `node scripts/check-contrast.cjs` | **pass** — 42 pairs. |
| `sw.js` precache | `CACHE_NAME=pdf-editor-shell-v85`; **297** listed paths; **0** missing on disk; `sketchPad.js` / `sketchModel.js` / `wallStyle.js` **present**. |

`build:app` not run (per instructions).

---

## 4. Conformance reports

| File | Date (mtime / report) | Done | Partial | Missing | Different |
|---|---|---:|---:|---:|---:|
| `docs/conformance/P3a.md` | 2026-12-06 (report after fixes) | 28 | 2 | 3 | 1 |
| `docs/conformance/P3b.md` | 2026-12-06 | 12 | 3 | 0 | 0 |
| `docs/conformance/P3e.md` | 2026-12-06 | 12 | 2 | 0 | 0 |
| `docs/conformance/sweep.md` | 2026-12-06 | n/a | n/a | n/a | n/a (risk list, not Done/Partial grid; some items stale vs later commits) |

### Smallest fixes (deduped)

| Fix | Source | Size | Commit already? |
|---|---|---|---|
| Drop leftover `privacy` / `date` on Keep-it cards | P3a | S | no |
| Remove dead `js/capture/inboxPanel.js` (Rohan OK) | P3a / sweep | S | no |
| Palette: stop saying “delete” | P3a | S | no |
| Show stored preview image in triage detail | P3a | M | no |
| Packaged P3a Done-when / R2 hand checks | P3a | M | n/a (hand) |
| Fixed Boards/Kula/Clinic/SDOY/Life where-views | P3b | M | no |
| Optional `[at::]` / `[cal::]` / priority writers | P3b | M | no (P3f owns cal) |
| Layout polish vs to-do sketches | P3b | L | no |
| Packaged 500-item smoothness + Done-when | P3b | M | n/a (hand) |
| Re-run `look-shots` for phone/tablet PNGs | P3e | S | viewports in `14226db`; PNGs not regenerated |
| Packaged P3e Appearance Done-when | P3e | M | n/a (hand) |
| Further leftover chrome/PDF literals | P3e / sweep | L | partial (`86737d5`) |
| Ctrl+J wiring | P3b / sweep | S | **yes** `56af592` |
| To-do journal `reason` | P3b | S | **yes** `28760e9` |
| `get_open_todos` parity | P3b | S | **yes** `f76a277` |
| Shared `parseQuickAdd` for Add box | P3a/P3b | S | **yes** `00172c3` / `c6dc631` / `7d5bde1` |
| Keep sketch tokens + sw.js precache | P3e / sweep | S | **yes** `107e404` |
| Bundle Caprasimo/Figtree offline | P3e | S | **yes** `07bee28` |
| Remove unused `settle` | P3e | S | **yes** `fdfc9fe` |
| Keep-it attachment move + drop capture tags / quote rank | P3a | S | **yes** `4d42b9e` / `9aecee1` |
| Satchel vault writes → journal (actor `satchel`) | sweep C1 | L | no |
| Folder-app / Home moves / other unjournaled writers | sweep C3–C8 | L | no |
| Shared `tests/fixtures/contracts/` | sweep | M | untracked only in wt-a6 |

---

## 5. Open items from the plan

**Needs Rohan's hands** (plan + handoff):

| Item | Status |
|---|---|
| Push `claude/kula-daily-use-2026-11` from his terminal | **not done** — local ahead of origin by **15** |
| Google Takeout Keep export in a scratch folder | **can't tell** |
| Google Cloud console steps (start of P3f) | **not done** (P3f not started) |

**Specifics requested:**

| Item | Status |
|---|---|
| Worktrees in vault/project folder | **not done** — `wt-a1-online-copy`, `wt-a2-look` still under project folder |
| Stray root `homeController.js` / `preload.cjs` | **still exist**; **tracked** on daily (`git ls-files`); sizes differ from `js/home/…` and `electron/…`; app imports **`js/home/homeController.js`** and **`electron/preload.cjs`** only (root copies not imported) |
| `.stignore` for `wt-*` | **not done** — `Organized\.stignore` has no `wt-*`; no project-level `.stignore` |
| Worker redeploy + clean-install doc | Doc exists: `docs/online-copy-clean-install.md`. Redeploy / clean-install **result unknown** (plan boxes unchecked) |
| Push of `claude/kula-daily-use-2026-11` | **on remote but stale** — remote at `e868c4f`; local **15 ahead** |

---

## 6. Next actions (priority order)

| # | Who | Exact command / prompt | Blocks |
|---|---|---|---|
| 1 | Rohan by hand | `git push -u origin claude/kula-daily-use-2026-11` (from inner repo) | Sandbox cannot push; remote 15 behind |
| 2 | Rohan by hand | Close Kula → `npm run build:app` → open `dist\win-unpacked\Kula.exe` | Packaged Done-when for P3a/b/e; unsaved work if killed |
| 3 | Rohan by hand | Packaged smoke: Appearance Paper & Ink; Ctrl+J to-do; Add box 20 captures; 10 keyboard triages; Keep it w/ picture | Confirms R1/R2 narrative |
| 4 | Rohan by hand | Online-copy clean-install per `docs/online-copy-clean-install.md`, then Worker redeploy from Settings; log pass/fail (no secrets) | R1; P0.3 open boxes |
| 5 | Rohan by hand | `git worktree move` `wt-a1-online-copy` and `wt-a2-look` → `C:\KulaAgents\…`; add `wt-*` to Syncthing ignore if Organized is shared | Sync noise / vault pollution |
| 6 | Rohan by hand | OK to delete root `homeController.js` + `preload.cjs`? (then one chat deletes) | Accidental edits of dead copies |
| 7 | One chat | Commit or discard untracked `docs/conformance/{P3b,sweep}.md` + dirty `P3a.md`; keep report in sync with HEAD | Reset chat needs a clean tree |
| 8 | Integrator / one chat | Land Satchel: review wt-a6 dirty tree, journal actor `satchel`, contract fixtures, CI APK; do **not** merge until desktop journal gaps triaged | P3d / sweep C1 |
| 9 | One chat | Smallest remaining S fixes: Keep-it `privacy`/`date`; triage preview image; palette “delete”; optional dead `inboxPanel` removal after #6 | Conformance leftovers |
| 10 | Rohan by hand | When ready for P3f: Google Cloud console + Kula calendar OAuth (`calendar.app.created`) | P3f start |

### Chats I still need

1. **Integrator / reset chat** — push hygiene, conformance doc commit, stray-delete after OK, worktree move checklist, queue Satchel journal.
2. **Satchel chat (A6)** — finish untracked `satchel/`, journaled writes, assemble/CI proof.
3. **Polish chat (optional)** — S leftover conformance fixes (#9) after packaged smoke.
4. **P3f chat (later)** — only after Google Cloud hand steps.

Everything else (A1–A5 feature merges on daily, token/contrast/sw green, P1 on `main`) can stay closed until a merge-to-`main` decision.
