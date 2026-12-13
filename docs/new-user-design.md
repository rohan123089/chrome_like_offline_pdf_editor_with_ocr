# Kula for someone who isn't Rohan: design draft v1

Written 2026-12-10 from reading the code and docs. Nothing here was run. **[GUESS]** marks inference, **[DECIDE]** marks a choice only Rohan can make. The step-by-step setup text is in `first-run-guide.md`; this file is about *what Kula should be* for a new person.

**Update after Rohan's answers (2026-12-10):** new users are friends for now. Kula is a general PDF and notes app that can be a med-study tool, and more broadly **a vault of information that helps run your digital life**. The first-run flow in section 4 is the right direction. The new problem is that the friends use Macs and Rohan can't test one; see section 7.

## 1. The core problem

Kula grew inside one vault, built around one person's life. Right now a new user gets an app that assumes that vault. Three things are tangled together and need pulling apart:

1. **The app**: PDF editor, notes, study, capture, Claude access. Usable by anyone.
2. **A convention**: a few folder names and note formats the app depends on (`Inbox/`, `Keep/`, `Capture/`, `Rules/`, `type:` properties).
3. **Rohan's vault**: his courses, his class READMEs, his plans (`Kula-Implementation-Plan`, `Kula-Master-Plan`), his privacy folders. This is content, not product, and none of it ships with the app. Several plan documents the repo points to live only in his vault, so a new user (or a new Claude session) can't read them.

The design goal: **the app ships the convention and a starter; the user's own content stays theirs; anything personal is a setting, not code.**

## 2. What is fixed, what is a default, what is Rohan-only

From grepping `js/` and `electron/`:

| Thing | Today | Should be |
|---|---|---|
| `Inbox/`, `Keep/` (+ `_archive/`, `_attachments/`), `Capture/` | Hard-coded names in capture, wall, Satchel and the Keep host (`keepHost.cjs` matches `^Keep/...`) | **Fixed convention.** Satchel and desktop must agree. Kula creates them on first run, and Satchel already creates `Inbox` as you use it. Don't make these renamable in v1. |
| `Rules/` folder, `agent/rules-starter/*.md` | Starter rules are written to "work with **Rohan**, not past him" and `study-md-shape` is shaped for his study notes **[GUESS on the last one, not read in full]** | **Default.** Reword starters to "the user", copy them into the new vault's `Rules/` on first run, let the user edit. |
| Privacy zones: `Personal Documents`, `Records`, `Photos`, `Receipts` | Defaults in `electron/privacyZones.cjs`, mirrored in `js/privacyZones.js`, `excluded.cjs`, `aiAccessPanel.js` (four copies to keep in sync) | **Default, user-editable.** Safer to start with *nothing leaves the PC* until the user picks folders. Note that a zone named for a folder that doesn't exist protects nothing. |
| Course notes: `type: class-readme`, `study-log`, `question-set`, `binder` | Study features assume a course hub plus lecture PDFs (medical-school shaped) | **Optional feature, not core.** Works for any course-like folder; wording and examples are medical (Step 1 vignettes). Make the examples generic. |
| Syncthing folder id `organized`, appId `com.rohanw.*`, vault root `Organized\` | Rohan's names | Folder id should come from the user's vault name; appId is invisible to users, leave it. |
| Plan documents in the vault | Referenced by `docs/claude-code-handoff.md` | Move the parts a contributor needs into `docs/`, or say plainly they are private. |

Takeaway: there's no deep structural lock-in. The fixed part is small (three folder names). The big gap is that **nothing creates or explains the structure for a new vault**. I found no first-run or welcome screen in the app **[GUESS: grep for onboarding/welcome hit unrelated files only]**.

## 3. How to explain Kula (plain words, for the first screen and the README)

> Kula keeps your PDFs and notes in an ordinary folder on your computer. Nothing is locked in. Your phone adds things to that folder. Claude can help with it, but only with what you allow.

Three sentences of model, then one picture with three rings:

- **Ring 1, your folder.** Plain `.md` notes and PDFs. Works alone, no accounts, no internet.
- **Ring 2, your devices.** Satchel on your phone adds captures to `Inbox/`. Syncthing keeps folders matched.
- **Ring 3, Claude.** An encrypted copy on *your* Cloudflare lets Claude read what you pick, even when the PC is off. It proposes edits; you approve; everything has Undo.

Ship Ring 1 as the whole first-run experience. Rings 2 and 3 are "later, when you want it", each with its own button. This also lets us be honest that Rings 2 and 3 are the unproven parts today.

## 4. Proposed first-run flow (desktop)

1. **Pick or create your folder.** Two buttons: *Use a folder I already have* (an existing Obsidian vault is detected by `.obsidian`) and *Start a new one*. New creates `Inbox/`, `Keep/`, `Capture/`, `Rules/` and one welcome note that explains the folders in two lines each.
2. **Choose what you'll use it for.** Not a quiz: three tick boxes (Read and mark up PDFs · Take notes · Study for exams). They only decide which home-screen shortcuts show. **[DECIDE]** whether this is worth building or whether one default layout is enough.
3. **Pick your private folders.** A list of the folders just found, with "Keep this one off Claude and the online copy" on each. Replaces the hard-coded `Personal Documents` list.
4. **Done. Try it**: open a PDF, highlight, Ctrl+Shift+C to capture a thought. Then a plain card: *Add your phone* and *Let Claude help* as optional next steps.

Existing users (Rohan) skip all of this: detect an existing vault and leave it alone.

## 5. Fitting Kula to someone else's structure

People already have folder habits. The rule should be: **Kula adapts to existing folders, it never reorganises them.**

- Only `Inbox/`, `Keep/`, `Capture/`, `Rules/` are Kula's. Everything else in the vault is read in place.
- Course/study features key off *properties* (`type: class-readme`), not folder names, so any layout can opt in by adding a property. Make "turn this folder into a course" a right-click action that writes the property for them.
- The quiz reader already parses many question formats from plain notes (`mdQuiz.js`), which is the right instinct: **accept what users have, don't demand a template.**
- Starter templates (course, project, journal) as optional "New from template" items, never forced.

## 6. How users make their own things for Kula

What exists in the code that a user could actually use:

| Way | What it is | State |
|---|---|---|
| **Rules** | Markdown files in `Rules/` with frontmatter that tell agents how to behave in a folder or note type | Real, with a store (`rulesStore.cjs`). Starters are Rohan-flavoured. |
| **Keep cards** | Markdown in `Keep/` with a `rank` | Wall UI is built (`js/keep/`); updated 2026-12-11 |
| **Notes with properties** | `type:`, tags, `[[file.pdf#page=N]]` links | Real |
| **Claude proposals** | User asks Claude to draft a note or edit; they approve | Real once Ring 3 works |
| **MCP / AI Access** | Any MCP-capable app can read and edit permitted notes | Real, local only |
| **Scripts** | `scripts/` is listed read-only to agents; there's no user scripting feature | Not a feature |

So "make your own things" today means: write Markdown with conventions, add rules, and ask Claude. A real extension story (templates, user-defined note types, panels) doesn't exist and I'd say don't promise one. **[DECIDE]** whether a v1 goal is just **templates + rules**, which fits the architecture and is small.

## 7. What blocks "works for a new user"

Ordered by how early the user hits it:

0. **Mac is untested and has a hole.** See below.
1. **Can't download**: releases are in a private repo (friends can be added as collaborators as a stopgap, **[GUESS]** a private repo's release assets need that access).
2. **No first-run experience**: nothing creates or explains the folders.
3. **Unsigned installer** warning.
4. **Defaults aimed at one person**: rules text, privacy list, medical examples.
5. **Cloudflare setup** is long and has never been run clean by anyone but Rohan; a known setup bug (KV id not parsed) was queued as P0.3 **[GUESS: unfixed]**.
6. **Phone pairing** never verified on a real phone; Syncthing on Android needs a manual add.
7. **Three overlapping sync systems** with no recorded split.
8. **Two Cloudflare Workers/tokens** for online copy and live editing.

None of these are design problems except 7 and 8; the rest are work.

## 8. Decisions needed from Rohan

1. **Is "new user" a stranger or a friend?** If friends and classmates for now, private repo plus direct help is fine and items 1 to 3 shrink. If strangers, repo or downloads must become public and the installer signed.
2. **Is the first-run flow in section 4 the direction?** Especially "Ring 1 only at first, accounts later".
3. **Sync roles** (Syncthing, Cloudflare, Drive). Proposed in `kula-status.md`, still not decided.
4. **Medical-school focus.** Keep study features as the headline, or position Kula as a general PDF-and-notes tool with study as one feature? It changes the README and examples.
5. **Extension scope:** templates and rules only, or something bigger?

## 9. Suggested next steps (small, in order)

1. Generalise defaults: reword starter rules, replace the hard-coded privacy list with a first-run choice, unify the four zone copies.
2. Build the first-run "create or pick a folder" screen and the starter folders and welcome note.
3. Walk `first-run-guide.md` on a clean Windows profile and fix what breaks (Rohan's own `online-copy-clean-install.md` checklist already does half of this).
4. Decide 1 to 4 above, then rewrite the README top section for a stranger.

## 10. Macs, when you can't test one

What exists: a CI job on `macos-latest` builds an Apple-silicon `Kula-mac-arm64.zip`, ad-hoc signs it, and publishes it as `desktop-mac-latest`. The code has some Mac handling (kula:// links, a note about Finder file associations). That's all. It never launches the app or runs a test on macOS, and the README doesn't link the Mac download.

Known Mac gaps from the code and workflow:
- **No Syncthing, whisper or shared OCR hub** in the Mac build. Satchel's file sync therefore has no Mac counterpart, which breaks the "phone captures reach your folder" story for the very users you're targeting. Without a fix, the Mac phone path has to be the Cloudflare online copy alone, so Satchel would need to write captures through it. **[DECIDE]** this is the most important design question for friends. Options: ship a Mac Syncthing build (the Syncthing project publishes one), or make the online copy carry phone captures.
- **Apple silicon only.** Older Intel Macs get nothing. Check what friends have.
- **Unnotarized.** Right-click Open the first time. Notarizing needs a $99/year Apple developer account. Fine for a few friends.
- **Windows-only helpers**: `Open Kula.bat`, registry file-association, `%APPDATA%` paths in docs and messages.
- **No iPhone app.** Satchel is Android only. If the friends use iPhones, phone capture doesn't exist for them. Worth asking them.

Ways to verify Mac without owning one, cheapest first:
1. **Add a macOS CI test job**: run `npm ci` and `npm test` (the node tests) on `macos-latest`. Catches path, shell and platform bugs. Free for private repos within limits **[GUESS: macOS minutes cost more than Linux on private repos]**.
2. **Add a launch smoke test on macOS CI**: start the built `Kula.app` with Playwright's Electron support, assert the window opens and the Home screen renders, and save a screenshot as a build artifact. You can look at the picture. There's already an e2e set (`npm run test:e2e`) to reuse.
3. **Ask one friend to be the Mac tester** with a short checklist (install, open a PDF, highlight, quit, reopen, quick capture), reporting back a screenshot or the error text. First-run guide steps are already written as that checklist.
4. **A cloud Mac** (for example a rented Mac mini by the hour) if you want to see it yourself. Most expensive and not needed at first.

Recommendation: do 1 and 2 first (small, no cost to you), then 3 with one friend. Only then spend effort on the Syncthing-on-Mac question, since it changes what Satchel pairing means for them.

## 11. Sync channels (decided by Rohan 2026-12-10, with my reading)

**Syncthing is the main vault sync**, on Windows, Android and Mac. The online copy is the encrypted backup, what Claude reads, and the fallback route for phone captures when Syncthing can't connect. Google Drive is optional. Neither of the two is "whichever is faster": one owner for the vault's files avoids conflict copies.

**The shared clipboard is a separate, fast channel**, not part of vault sync. From `docs/shared-clipboard.md` and the code: Kula polls the laptop clipboard while open and the Satchel keyboard (Android only, it needs to be the default keyboard) reads the phone's. Items go through the **live-editing relay** (`js/syncKit/clipboardSession.js`, `ClipboardVaultSync.kt`) into `{vault}/.kula/shared-clipboard.md`, and images into `{vault}/.kula/clipboard-blobs/`, kept 7 days. So it's near real time and small, and it depends on path C (the Cloudflare or same-Wi-Fi relay), not on Syncthing.

Things this raises **[GUESS, from reading, not tested]**:
- The clipboard files live inside the vault, so Syncthing may also copy them. That's two channels writing one file. `.kula/shared-clipboard.md` and `.kula/clipboard-blobs/` should probably be ignored by Syncthing so only the relay carries them. The default ignore list only covers `.kula/collab-docs/`, and I didn't find a Syncthing ignore file.
- The clipboard needs the live relay, which means a second Cloudflare setup (second Worker and token) unless it's folded into the online-copy Worker. That's decision 8 in section 7 and gets heavier for a friend.
- Satchel is Android only, so there's no clipboard sharing with an iPhone.
- Privacy: clipboards hold passwords and private text. Something encrypted end to end and ignored by Claude by default is needed. I haven't checked whether the relay encrypts it.
