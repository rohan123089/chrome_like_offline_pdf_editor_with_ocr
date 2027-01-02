# Kula first-run guide (draft v1)

For a new person setting up Kula for the first time: the desktop app, the Satchel phone app, their own encrypted online copy on Cloudflare, and Claude.

**How to read the marks.** Anything marked **[GUESS]** is inferred from the code or docs and has not been run on a real machine. **[OPEN]** points to a decision in the last section that changes what this guide should say. `docs/kula-status.md` says the online copy and pairing have never been tried end to end with a real phone, so treat steps 3 to 5 as unproven until Rohan has walked them once.

Time: about 10 minutes for steps 1 and 2, then about 20 for Cloudflare, Satchel and Claude.

## What you are setting up

| Piece | What it is | Where it lives |
|---|---|---|
| **Kula (desktop)** | The PDF and notes app. Your vault folder is the source of truth. | Your Windows PC |
| **Satchel** | Pocket app for phone and tablet: capture, check, read. No database of its own. | Your phone |
| **Online copy** | An encrypted copy of the folders you choose, kept in your own Cloudflare account. | Cloudflare (a Worker, an R2 bucket and a KV store) |
| **Claude connector** | Lets Claude search and read the notes you allowed, even when your PC is off, and propose edits you approve. | Same Worker |

The files are encrypted before they leave your PC. The Worker never holds the file key.

## 0. What you need
- A Mac (Apple silicon or Intel) or a Windows PC. Friends are mostly on Macs and Rohan has no Mac to test on, so the Mac path below is **untested by a human**. CI has launched the Mac app and opened a PDF on both chips (Dec 31 smoke run), nothing more. See "Mac notes".
- An Android phone for Satchel.
- A free Cloudflare account. R2 must be turned on, which may ask for a card. The first 10 GB are free.
- A Claude account (claude.ai) for the connector. For the optional "Claude" engine inside Kula you also need Claude Code installed.
- An Obsidian-style vault folder (a folder of `.md` notes and PDFs). Kula works with plain folders too. [GUESS: a brand-new user with no vault is not covered anywhere in the docs. A "Create your first vault" step probably belongs here.]

## 1. Install Kula on your PC
**Windows**
1. Open the **desktop-latest** release on the repo's Releases page and download `PDF-Editor-Desktop-Windows-Setup.exe`. [OPEN: the repo is private, so a new user cannot download it. See decision 4.]
2. Run it. Windows SmartScreen will warn because the installer is not code-signed: choose **More info**, then **Run anyway**. [OPEN: signing, decision 1.]

**Mac**
1. Open the **desktop-mac-latest** release and download the zip for your chip: `Kula-mac-arm64.zip` for Apple silicon (M1 and newer) or `Kula-mac-x64.zip` for Intel. (Apple menu, About This Mac, shows which you have.) Unzip it and drag **Kula.app** to Applications.
2. First launch: right-click **Kula**, choose **Open**, then **Open**. If the dialog only offers Cancel, go to System Settings, Privacy & Security, scroll down and click **Open Anyway**. The app is ad-hoc signed, not notarized, so macOS warns once about an unidentified developer.
3. If macOS says the app is "damaged", run `xattr -dr com.apple.quarantine /Applications/Kula.app` in Terminal, then open it again. [GUESS: common for unnotarized downloads, not seen with Kula yet.]
4. Kula may ask to use the microphone (audio notes) and for access to folders you pin. Allow what you want to use.
5. The first time Kula saves a key (Cloudflare set-up or sharing), macOS may ask to use "Kula Safe Storage" in your Keychain. Click **Allow** (enter your Mac login password when asked). [GUESS: Electron's key storage on macOS works this way.]

Then, on either system:
3. Open Kula. Pin your vault folder on Home. [GUESS: exact wording of the Home button.]
4. Optional: to make Kula open your PDFs, choose Kula for `.pdf` in Windows Settings. Windows only lets you do this yourself.

Developers can instead clone the repo and double-click `Open Kula.bat`. That path is for Rohan's own PC and is not the new-user route.

## Mac notes
- **Online copy only on Mac (decided 2027-01-02).** The Mac zip leaves out Syncthing, whisper speech-to-text and the shared OCR hub. On a Mac, notes and captures move between devices through the Cloudflare online copy (step 3) and live editing, not Syncthing. Settings shows "Not on Mac" for Files, and the Satchel pairing code leaves file sync out. Set up the online copy first on a Mac; it is the only sync there. Speech-to-text and the shared OCR hub are not on Mac.
- **Default PDF app:** the Windows registry helper does not run. In Finder use Get Info, Open with, Change All.
- **Paths in this guide** (`%APPDATA%`, `Open Kula.bat`) are Windows. [GUESS: the Mac equivalents are under `~/Library/Application Support/Kula`.] Ctrl in shortcuts is Cmd on a Mac (Settings is Cmd+,).
- **Little of the Mac build has been run.** The Dec 31 smoke run launched the packaged app on an Apple-silicon and an Intel runner and opened a PDF (0 console errors). No human has used it, and notes, Settings, the Agent tab and the Cloudflare set-up are untried on a Mac. The Mac release is rebuilt only on a release tag or by hand, to save GitHub minutes, so check the release date before sending it to a friend.

## 2. Check Kula works before adding anything else
Open a PDF, highlight a line, save, and reopen it. If that works, the desktop side is fine. Quick capture (Ctrl+Shift+C) works while Kula is open and focused. It will not work with Kula closed.

## 3. Set up your own online copy (Cloudflare)
Source: `docs/online-copy-clean-install.md`, `electron/cloudVault/deploy.cjs`. **Never paste your token, passphrase or recovery key into chat or a note.** Type them into Kula only.

1. Create a Cloudflare account and, in the dashboard, open **R2** once to turn it on.
2. Make an API token: My Profile, API Tokens, Create Token, use the **Edit Cloudflare Workers** template, add **Account, Workers R2 Storage, Edit**, and set Account Resources to your account.
3. In Kula: **Settings, Online copy, set up**. Paste the token. Leave the passphrase blank to get a strong generated one, or type 16 or more characters.
4. Kula creates the key-value store and the file bucket, deploys the Worker and sets its secrets. The token is used for that run and not saved.
5. **Write down the passphrase and recovery key now** (a password manager is best). Kula shows them once. Lose both and the online copy cannot be opened.
6. Open **Folders**. `Personal Documents` and `Records` are kept off by default. Switch on **Back up** and **Claude can read** for the folders you want, then **Back up now**.

Known risks: a first-run bug where setup said Cloudflare "didn't say its id" was marked for fixing (P0.3) and may or may not be fixed in your build. The first-ever real deployment is described as done on Rohan's account only. [GUESS: a user whose Cloudflare account has no R2 enabled hits a friendly message, per `deploy.cjs`, but this has not been seen live.] [OPEN: every user needs their own Cloudflare account and a token. Decision 2.]

## 4. Pair Satchel (phone) by QR
Source: `satchel/README.md`, `docs/sync-pairing-fix-plan.md`.

1. On your phone, open the **satchel-latest** release and install `Kula-Satchel-Android.apk`. Allow installs from this source if asked. [OPEN: private repo again, decision 4.] Updates install over the top. Never uninstall first, since that erases pairing.
2. In Satchel, work through first-run setup, then step 3, **Scan QR from laptop**.
3. On the PC: **Settings, Sync & devices, Phone & devices, Pair a device, Show QR code**. [GUESS: that menu path is from the README. The sync-pairing plan (2026-12-07) proposes reorganising Settings into exactly that tab, so confirm it exists in your build.]
4. Scan it. Scanning uses Google's code scanner and needs Google Play services. If it is not available, paste the pairing text instead.
5. The QR sets up the online copy and live editing by itself. For file sync, Satchel copies the laptop's Syncthing ID and opens the Syncthing app: tap **Add device**, paste, and accept the "organized" folder. Then tap **Accept** on the laptop (Files).

Known failures: an old Satchel build cannot read the combined `kula-phone-v1` or `v2` code and rejects it. If you see that, update Satchel first. Pairing live editing with no relay configured can report success but never connect. Neither was verified on a real phone. [Sync roles are decided; see decision 3.]

## 5. Connect Claude
1. In Kula: **Settings, Online copy, Connect Claude**, and copy the address (a `workers.dev` URL).
2. In Claude: **Settings, Connectors, Add custom connector**. Paste the address and sign in with your passphrase.
3. Ask Claude: "Run kula_status." You should see note and PDF counts and a recent "last push".
4. Test: ask Claude to search a word you know is in a backed-up note. Ask for something in `Personal Documents` or `Records` and confirm it finds nothing.
5. Claude changes are proposals, not edits. Approve under **Suggestions** in Settings. Every change is in the note's History and can be undone.

Optional, separate: **Tools, AI Access** connects Claude Desktop or Claude Code, Cursor, Codex or ChatGPT to the app on this PC (local only, through `127.0.0.1`). That works only while the PC is on, unlike the Cloudflare connector.

## 6. Optional extras
- **Google Drive sync** needs your own Google OAuth client (`docs/cloud-sync-setup.md`). It is not needed for any step above. [Optional by decision 3.]
- **AI Tools engines**: Ollama, a built-in model, online keys, or Claude through Claude Code. Quick (offline) needs nothing.

## Open decisions that change this guide

1. **Installer signing.** The Windows installer is unsigned, so every new user hits a SmartScreen warning. Options: buy a code-signing certificate (Azure Trusted Signing or a standard certificate, ongoing cost), or keep the warning and the "More info, Run anyway" step in this guide. **Suggestion:** keep the warning for the first few users, sign before wider release.
2. **One Cloudflare account per user.** Each user deploys their own Worker, R2 and KV and holds their own token. That gives privacy and no shared hosting cost, but it is the heaviest step in this guide (account, R2, token, recovery key). The alternative is a hosted Kula service, which breaks the "your own data" promise and means running infrastructure. **Suggestion:** keep per-user for now and add a screenshot walkthrough of step 3.
3. **Sync roles (decided 2026-12-10).** Syncthing is the main vault sync. The Cloudflare online copy is the encrypted backup, what Claude reads, and the fallback route for phone captures. The shared clipboard is a separate fast channel through the live relay. Google Drive is optional and not part of first run. **Mac (decided 2027-01-02):** Syncthing is not bundled; Mac friends use the online copy only for now.
4. **How new users get the downloads.** Releases live in a private repo, and the README says private-repo Pages cannot host the PWA. Options: make the repo public, use a separate public releases repo, or host downloads elsewhere. Until chosen, steps 1 and 4 only work for someone with repo access.
5. **No-vault newcomers.** Nothing documents what a user with no existing notes does first. Decide whether Kula creates a starter vault.
6. **Mac, and how to verify it.** Friends use Macs; Rohan can't test one. Unnotarized Apple-silicon and Intel zips exist, with no Syncthing (online copy only, decided 2027-01-02). The Dec 31 CI smoke run launched both and opened a PDF; a friend still has to walk `docs/sharing-test-checklist.md` on a real Mac. Satchel is Android only, so friends with iPhones have no phone app. See the design doc, section 7.

## Sources
`README.md`, `docs/kula-status.md`, `docs/online-copy-clean-install.md`, `docs/sync-pairing-fix-plan.md`, `docs/cloud-sync-setup.md`, `docs/claude-code-handoff.md`, `satchel/README.md`, `electron/cloudVault/deploy.cjs`, `relay/kula-mcp/src/index.js`, `.github/workflows/`. Nothing here was run. The menu names come from docs, not from opening the app.
