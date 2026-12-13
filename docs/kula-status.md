# Kula: what exists, what is only drawn, what is disconnected

Checked on 2026-12-03 by reading the code, running the tests and looking at git. This is the front door. The detailed designs are in `keep-and-todo-plan.md` (six passes, newest at the bottom) and `remote-access-and-phone-plan.md`.

## 1. Real: in the code, wired in, tests pass
| Piece | Where | State |
|---|---|---|
| Online copy (encrypted, your Cloudflare) | `electron/cloudVault/*`, `electron/cloudVaultHost.cjs` (registered in `main.cjs`), `preload.cjs` API, Settings section in `js/settingsPage.js`, saved-pill hook in `js/app.js` | 2 test files pass. **Never run against a real Cloudflare account. Settings screen never opened in the running app.** |
| Quick capture to `Inbox/*.md` | `js/capture/quickCapture.js`, `captureFormat.js` | Tests pass. In-app only: the hotkey works when Kula is open and focused. |
| Inbox "new" counter | `js/capture/inboxSeen.js` used by `js/home/homeController.js` | Tests pass. Only a counter. There is no triage screen. |
| To-do, first version | `js/todo/todoModel.js` (reads `- [ ]` lines with days), `todoPanel.js`, `electron/todoHost.cjs` (registered in `main.cjs`) | Tests pass. A plain list, first 500 open items, opened from a command. No lists, steps, folding, stars, filter, shade or paging. |
| Claude-from-anywhere relay | `relay/kula-mcp/*` (bundled in `package.json`) | Its test passes. **Deployed? Unknown: no address recorded anywhere.** Test was not in the main runner until today. |
| Nook auto re-send of Study Journeys (added 2026-12-08) | `electron/nookBundle.cjs` (`checkAutoResends`, run by the 4 s timer), `nook-autosend.json` in userData; off with Nook setting `autoResendJourneys: false` | Unit test passes. A journey `.md` sent to the Nook once is rebuilt and re-sent after each save (same Library item, reading place kept). **Not tried against a real Nook or the running app.** |

## 2. Only drawn (mockup boards, no code)
Keep wall (desktop and phone), tinted cards, drag to arrange, per-page style, neutral light and dark themes, editable to-do lists, the pull-down to-do and the global add shortcut, desktop Inbox triage, share-in from other apps, reader mode, capture bubble, Google Keep import, phone storage and backup screens, calendar owned by Kula, the phone layout and bottom bar.

## 3. Not started, and not just the screens
- Global shortcut that works with Kula closed: nothing in `main.cjs` registers one.
- Calendar: no calendar code exists.
- Keep wall and the card drag layer: none. (`js/board` is the PDF board, a different thing.)
- Neutral light and dark themes: `tokens.css` is still only the cream and brown set.
- Phone app: `tablet/` is a tablet app (Kotlin, Compose). It has no phone layout, share target, capture, reader, bubble or online-copy client.
- Importer for Google Keep.

## 4. Disconnected or in conflict
1. **Three sync systems.** Google Drive sync (`README.md`, `js/syncPanel.js`, `docs/cloud-sync-setup.md`), Syncthing (`tablet/syncthing`, `scripts/fetch-syncthing.cjs`), and the new Cloudflare online copy. Needs one decision on which does what. **Decided 2026-12-10 (Rohan): see "Sync roles" below.**
2. **Stray copies at the project root:** `homeController.js` and `preload.cjs`. They are older, untracked versions of `js/home/homeController.js` and `electron/preload.cjs` (different sizes). Easy to edit the wrong one. Not loaded by the app. Safe to remove once you agree.
3. **Work not saved in git.** Branch is 4 commits ahead of GitHub (not pushed). 31 untracked paths, including all of the online copy, the to-do, quick capture and the relay. 27 files have real edits.
4. **Line-ending noise.** 567 files show as modified, but only 27 have real changes. Most are line endings. A `.gitattributes` would stop it hiding the real changes.
5. **Docs scattered** across 11 files in `docs/`. This page is the index.
6. **Mockup vs app names.** The mockup's bottom bar is Keep, To-do, +, Library, More. The app today uses Home and a sidebar. Needs one agreed set of names before the phone work.
7. **Four boards still use the old look** (Library, Notes, PDF reader, Sync).

## 5. Next, in order
1. Commit and push what exists (three commits: online copy; to-do and capture; the rest).
2. Pick the sync roles (item 4.1).
3. Open the app once and look at Settings, the to-do and quick capture. Everything so far is tests and code reading.
4. Real Cloudflare deploy test of the online copy and the relay.
5. Desktop: Inbox triage, pull-down to-do with the global shortcut, then the Keep wall.
6. Phone: capture and share-in, then the rest.

## Update 2026-12-03 (evening)
The checks above were from the morning. Since then: the online copy was deployed to a real Cloudflare account and the Claude connector works (540 notes, 552 PDFs mirrored); the desktop was rebuilt with the new build; the Add to Inbox box opens in the app. The three commits are made locally; pushing to GitHub is still pending. Still not done: Inbox triage screen, phone share-in, Keep wall, calendar. Decisions are locks 26 to 31 on `Kula-Master-Plan` (vault); the forward plan is `Kula-Implementation-Plan` P0 and P3a to P3f; board-work context is `Kula-Plan`. Look: Paper & Ink. Phone app: Kula Satchel (separate app). Keep cards: `Keep/` folder.

## Update 2026-12-04
- The forward plan is now complete: `Projects/Kula-Implementation-Plan` (in the vault) has the end product, rules for every step, the Paper & Ink look with contrast-checked values, file-format contracts, release gates R1 to R6, and a card for each step.
- Decided: Kula Satchel is one app with two layouts; desktop first, then phone; the calendar uses Kula's own Google sign-in (narrow scope, consent screen in production).
- Nothing new is built yet. First work: P0.1 (audit the running app into the note `Kula today`) and P0.3 (online-copy fixes), then P3e (the look).
- Handoff for agents: `docs/claude-code-handoff.md`.

## Sync roles (decided 2026-12-10)
- **Syncthing is the main vault sync.** It keeps the laptop, tablet and phone in step.
- **Cloudflare online copy** is the encrypted off-site backup, what Claude reads when the laptop is off, and the fallback route for phone captures when Syncthing can't connect.
- **Clipboard** is a separate channel that copies constantly. It is not part of vault sync (see `shared-clipboard.md`).
- **Google Drive** is optional. Not confirmed either way, and not needed for first-run setup.

## Update 2026-12-11
- Sections 2 and 3 above are out of date. **Now built and merged:** Inbox triage (`js/inbox/`), Keep wall and Keep import (`js/keep/`), Satchel (`satchel/`, Android CI, PRs 7 and 21), share-in, clipboard sync (PR 14), the Kula MCP fix list (PRs 11, 18, 19, 23), Study button (PR 16), Mac build with smoke test and Intel build (PR 10), Nook work (PRs 24 to 27), first-run guide (PR 9).
- **Still not built:** pull-down to-do with a global shortcut that works with Kula closed, calendar, reader mode, capture bubble, first-run setup screen.
- **Merged but never run on real hardware:** clipboard sync on a phone, the Satchel inbox fix, Nook re-send, the Mac builds.
- Open: PR 28 (temporary MCP pictures). Vault copy: "Current state, Dec 11" in `Kula-Implementation-Plan`.
