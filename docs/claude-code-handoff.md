# Kula: handoff for Claude Code, v5 (2026-12-04)

For an integrator agent and the sub-agents it spawns. **The plan is the source of truth. This file only says where to start, who builds what, and the rules for working in parallel.** Do not copy the plan into your own plan; open it.

## 1. Read first, in this order
Vault paths under `Projects/` (vault root is `C:\Users\Rohan Waghray\Organized\`).
1. **`Kula-Implementation-Plan`**: the single forward plan. Read the sections *The end product*, *Rules for every step*, *The look: Paper & Ink*, *Contracts* and *Release gates*, then the card for your step (P0.1 to P0.4, P3e, P3a, P3b, P3c, P3d, P3f). Each card has Essence, Build, Tests, Done when, Do not.
2. `Kula-Master-Plan`: locks 1 to 32 (do not re-litigate), catalog. Rule: do not invent a parallel plan.
3. `Kula-Cursor-Agent-Split-Prompt`: how work was split across agents (shell owner, worktrees, reports, merge rules).
4. `Capture`: the Inbox contract.
5. Repo `docs/`: `kula-status.md`, `keep-and-todo-plan.md` (designs, six passes), `remote-access-and-phone-plan.md`, `wiring-guide.md`, `claude-mcp-change-list.md`.
6. `PDF-Editor-Design-System-Plan`, `Privacy-Zones-Plan`, `Journal-and-Approvals-Plan`, `Navigation-Plan`, `Kula-Space-Apps`, `Shared-Sync-Engine`, `Sync-Kit-Plan`.
7. `Kula-Mockups` (index of 26 layout sketches). Reference only: their palettes and bottom-bar names are not the app's.

Repo: `chrome_like_offline_pdf_editor_with_ocr` (`C:\Users\Rohan Waghray\Organized\Projects\chrome_like_offline_pdf_editor_with_ocr\chrome_like_offline_pdf_editor_with_ocr`). Branch `claude/kula-daily-use-2026-11`; 3 local commits are not pushed. The chat sandbox cannot push, so Rohan runs `git push -u origin claude/kula-daily-use-2026-11` in his own terminal.

Owner: Rohan, a medical student, not a developer: user-facing words are plain ("Keep it", not "route"). He dislikes the generic default AI look and wants distinctive design and smooth transitions. "Make it unique" does not work as an instruction: follow the concrete look and motion rules in the plan.

## 2. Decisions (final unless Rohan changes them)
1. Design: **A, Paper & Ink, warm**, light first, derived dark. Contrast-checked values are in the plan. Fonts stay a user setting.
2. Online copy: encrypted, on his own Cloudflare. Roles: Syncthing keeps his devices in step; the online copy is off-site backup, what Claude reads when the computer is off, and a route for sharing; Sync Kit is a separate Worker for live co-editing with other people.
3. Folders kept off the online copy are chosen in Kula's Settings. Defaults until then: `Personal Documents`, `Records`.
4. Keep wall: native view over Markdown cards in top-level `Keep/` (`_attachments/`, `_archive/`; nothing deleted). `Inbox/` is the arrival folder. Order is a per-card `rank`, not a shared file.
5. Phone and tablet app: **Kula Satchel**, one app, two layouts, Kula icon, separate from the full workspace app `tablet/`. Connects only through vault files. Built after the desktop screens. Tablet deferral date: 2026-12-13.
6. Calendar: Kula owns a Google calendar named "Kula" and signs in itself (scope `calendar.app.created`, consent screen "In production", refresh token in the OS keychain), plus a daily snapshot `Calendar/YYYY-MM-DD.md`. Claude's own connector keeps working too.
7. Order: P0, P3e Look, P3a Inbox, P3b To-do, P3c Keep wall, P3d Satchel, P3f Calendar.

## 3. What is real in code, and what is not
**Real:** online copy (`electron/cloudVault/*`, `electron/cloudVaultHost.cjs`, `scripts/cloud-vault.cjs`, a Settings section in `js/settingsPage.js`); Worker `relay/kula-mcp` (OAuth, Durable Object `KulaMirror` SQLite/FTS5, R2 `kula-files`, KV `OAUTH_KV`; secrets `OWNER_PASSPHRASE`, `INGEST_TOKEN`, `CONTENT_KEY`, `SEARCH_KEY`; the file key never reaches the Worker); sign-in lockout (`lockout.js`), protected paths (`tokenize.js`, `apply.cjs`); quick capture (`js/capture/quickCapture.js`, `captureFormat.js`, Ctrl+Shift+C), Inbox badge (`inboxSeen.js`); first to-do (`js/todo/*`, `electron/todoHost.cjs`, `tests/todo-model-tests.mjs`). Live: connector "Rohan-kula MCP", 540 notes and 552 PDFs mirrored. Claude tools: `kula_status/search/list/read/grep/backlinks/propose_change/change_status`.
**Known bug:** first Cloudflare setup said it "didn't say its id" (KV id not parsed from `wrangler` output). Fix is P0.3.
**Only drawn, no code (updated 2026-12-11):** pull-down to-do with a global shortcut, reader mode, capture bubble, phone backup, the calendar. The Keep wall (`js/keep/`), Inbox triage (`js/inbox/`), Keep import and share-in are now built; Satchel exists in `satchel/`.
**Unverified:** clean-install run of the online copy; whether cloud apply goes through the journal; exclusions; Instagram, TikTok and X previews; a real Keep Takeout export; P0 packaged checks.

## 4. Running agents in parallel (use the existing split rules)
- **One shell owner at a time.** Only one agent edits `app.js`, the note editor, Home, the tab strip or global CSS. Everyone else builds new modules, tests or assets plus **one short wiring block**.
- Each agent: its own git worktree and branch from the committed base. Merge lowest conflict first, shell owner last; `npm test` after each merge.
- Agents **never run `npm run build:app`**. The integrator builds; Rohan closes Kula first.
- Vault writes go through the journal wrapper with an actor and reason. No delete tool; use quarantine.
- Every agent ends with: branch, files changed, tests run and result, plan boxes ticked, shared files touched, up to 3 open questions, and a line in the plan's Log.
- Review each branch before merge; do a security review of anything touching the journal, the approval path, the cloud relay or Google sign-in.

| Agent | Step | Goal | May touch | Must not touch |
|---|---|---|---|---|
| **A0 Audit** (read-only) | P0.1, P0.2 | Run the packaged app, screenshot each screen, write the vault note `Projects/Kula-Today.md`: screens, real tokens and hard-coded colors, data folders, stray files, gaps. Then run the P0.2 checks and file failures as bugs | The new note only | All code |
| **A1 Online copy** | P0.3 | KV-id parse with fallback and retry reuse; cloud apply through the journal; Settings control for excluded folders with purge; clean-install run | `electron/cloudVault/*`, `electron/cloudVaultHost.cjs`, `relay/kula-mcp/*`, its section of `js/settingsPage.js`, tests | Everything else |
| **A2 Look** (shell owner while active) | P3e | Paper & Ink token sets beside the current one, Settings switch, bundled fonts, token and contrast scripts, `js/ui/motion.js` | `tokens.css`, `theme.css`, token wiring, scripts, Settings Appearance | Feature JS |
| **A3 Inbox** | P3a | Add box extensions, link preview, triage screen with the routing trail | New `js/inbox/*`, `js/capture/*`, one wiring block | Shell, to-do, Keep wall |
| **A4 To-do** | P3b | Lists, steps, pull-down, paging | `js/todo/*`, `electron/todoHost.cjs`, tests, one wiring block | Shell beyond that block |
| **A5 Keep wall** | P3c | Wall, drag, card open, Takeout importer | New `js/keep/*`, `js/keep/import/*`, one wiring block | Shell, A3's files, `js/board/*` |
| **A6 Satchel** | P3d | New Kotlin app, one app two layouts, share target, + sheet, to-do and wall, Inbox, Read | New app folder (for example `satchel/`) | Desktop code, `tablet/` internals |
| **A7 Calendar** | P3f | Google sign-in, "Kula" calendar, marked to-dos to events, daily snapshot | New `js/calendar/*`, `electron/calendarHost.cjs`, Settings Calendar section | Shell beyond one block |
| **A8 Mockups** (in the Claude chat) | later | Redraw new screens in Paper & Ink after A2 lands | The canvas | App code |

**Waves.** Wave 1 now, in parallel: A0, A1, A2 (A2 starts by reading A0's token list). Wave 2 after A0 and A2: A3, A4, A5 in parallel (A5 waits for A3's "Keep it" move to settle). Wave 3: A6, then A7. Rohan has to do some steps by hand: push the branch (P0.4), put a Google Takeout export of Keep in a scratch folder (before the importer), and do the Google Cloud console steps (start of P3f).

## 5. Environment gotchas
- **Rebuild:** double-click `Open Kula.bat` (runs `scripts/ensure-build.cjs`, launches `dist\win-unpacked\Kula.exe`). Close Kula and any leftover `Kula.exe` first; otherwise electron-builder fails on `dist\win-unpacked\resources`. Windows Defender has also locked `app.asar` before.
- **Line endings:** the index is LF and Windows files are CRLF; `.gitattributes` (`* text=auto`) hides the phantom changes. Do not mass-reformat.
- The folder `Kula-Mockups-2026-12-03/` sits inside the repo folder: move it out or add it to `.gitignore` (P0.4).
- Never put the passphrase, recovery key, tokens or Worker secrets in the vault or repo.
- The chat sandbox cannot reach `workers.dev` or push to GitHub; Claude Code in Rohan's terminal can.
- Eight old cloud proposals (ids 1 to 8) may still show as pending; reject them, do not apply.
