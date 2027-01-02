## Status: 🟡 active
_Last updated: 2026-10-04_

**One-line:** Local/offline PDF editor — annotations, Google Drive sync, OCR. Windows desktop app (Electron) plus a native Android tablet app (Kotlin, `tablet/`). Code lives inside the vault deliberately (not `C:\Projects`) to avoid disturbing Cursor's working setup.

**Built / working:**
- (see the rest of this README below for the actual build/usage detail — this project already had
  a real README before this status block was added)

**Not built / known issues:**
- Relationship to the separate `Canvas PDF opener` (CanvasVault) project in `C:\Projects` is
  flagged but not confirmed — they're structurally different tools, not the same project
- Cursor↔vault bridge pattern (piloted on Shelf) not yet set up here

**Current focus:**
- Board infinite paper (v2) shipped: camera + free PDF objects + Save-as-PDF parity
- Remaining single-doc: open centering, text typing layout, Obsidian open/Save

**Next steps:**
- [ ] Feel QA on packaged Electron (see `docs/qa-checklist.md` Board section)
- [ ] Obsidian open/Save single-PDF track (reuse Electron overwrite helpers)
- [ ] Confirm/deny the CanvasVault relationship

---

<!-- Existing README/setup content goes below this line -->

# Kula

Local / offline PDF editor with annotations, Google Drive sync and OCR, as a Windows desktop app and a native Android tablet app.

**Repo:** https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr

## Downloads

There are two different apps, each with its own download page. The links never change; every build replaces the file on its page.

### Tablet (Android)

**[Tablet app (Android)](https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr/releases/tag/tablet-latest)**: file `PDF-Editor-Tablet-Android.apk`.

1. Open that page on the tablet while signed into GitHub (the repo is private).
2. Tap **PDF-Editor-Tablet-Android.apk** under Assets.
3. Allow installs from this source if Android asks, then tap Install.

Updates install over the top and keep the app's data. It's the native Kotlin app in [`tablet/`](tablet/README.md), built by the **Build tablet app** workflow on every push that touches `tablet/`.

### Desktop (Windows)

**[Desktop app (Windows)](https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr/releases/tag/desktop-latest)**: file `PDF-Editor-Desktop-Windows-Setup.exe`.

1. Download **PDF-Editor-Desktop-Windows-Setup.exe** and run it.
2. The installer isn't code-signed, so SmartScreen warns the first time: **More info**, then **Run anyway**.

That's for other Windows machines. On your own PC, keep using `Open Kula.bat` / `npm run build:app` (below); installing the Setup there too would add a second copy that competes for `.pdf` files.

The older releases titled **Old web app (retired) 1.0.x** are the retired web-shell APK and no longer have downloads.

## Quick start (from GitHub)

```bat
git clone https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr.git
cd chrome_like_offline_pdf_editor_with_ocr
```

### Easiest on Windows

Double-click **`Open Kula.bat`** — the only launcher. Each run it:

1. `npm install` (first run, and when an update needs new packages)
2. Rebuilds `dist\win-unpacked\Kula.exe` if any packaged source is newer than the build
3. Points the Windows `.pdf` registration at that exe (so double-clicking a PDF opens the newest build)
4. Launches the exe

To get a newer version later, press **Settings > Updates > Update Kula**. It pulls `main` from GitHub, closes Kula, rebuilds and opens it again.

### Browser (no Electron)

Double-click **`Start-Web.bat`** (needs Python or Node), then open:

`http://localhost:8080/chrome_like_offline_pdf_editor.html`

Or from a terminal:

```bat
npm install
npm run web
```

### Phone / tablet

On an Android tablet, install the native app from [Downloads](#downloads).

The web version can also be installed as a PWA (browser → Add to Home screen) once Pages is live:

`https://rohan123089.github.io/chrome_like_offline_pdf_editor_with_ocr/`

Chrome/Edge on Android: open that URL → menu → **Install app** / **Add to Home screen**.

> **Private repo note:** Pages was enabled in workflow files, but this repo’s Free plan **cannot** host GitHub Pages while private (API: plan does not support Pages). To get the PWA install URL: make the repo **public**, or upgrade to Pro. Until then, use the tablet app from [Downloads](#downloads).

You do **not** need a custom host for Drive sync — PDFs live in your Drive folder either way. See [docs/cloud-sync-setup.md](docs/cloud-sync-setup.md) for OAuth origins / redirect URIs (add the Pages URL if you use the PWA).

## Commands

| Command | What it does |
|--------|----------------|
| `Open Kula.bat` | Install deps if needed, rebuild if stale, register `.pdf`, launch |
| `Start-Web.bat` | Static HTTP server + open browser |
| `npm run build:app` | Same rebuild + register as the launcher, without opening the app |
| `npm start` | Electron against current source (dev only; not what `.pdf` opens) |
| `npm run web` | Serve static app on port 8080 |
| `npm run dist` | Build Windows installer + unpacked exe |
| `npm run prepare:www` | Copy static app into `www/` (GitHub Pages) |
| `npm test` | Run in-browser test suites |

## Google Drive sync

No database: PDFs live in **your** Drive folder `Kula`.

1. Create a Google OAuth Web Client ID ([docs/cloud-sync-setup.md](docs/cloud-sync-setup.md))
2. Account → paste Client ID → Connect
3. Save / open the same files on desktop, tablet, and phone

## Study stickers

Annotate pocket → study sticker → drag a cover → click to reveal. On Download, choose covers / reveal all / omit.

## Open HTML as PDF

Open, drop, or use **More → Convert → HTML → PDF** with `.html` / `.htm` files. The app converts them offline to a multi-page PDF, then you annotate/export like any other PDF. Best with self-contained HTML (inline CSS/images); external relative assets may not resolve from a single file.

## AI Tools

**More → AI Tools** summarizes, explains, translates, answers questions about the document (with page citations), and writes study questions with answers and source pages. The first time it opens, a setup screen offers the engines this device can run and recommends one:

| Engine | Where it runs | Notes |
| --- | --- | --- |
| **Ollama** | This computer | Best private answers. Install from [ollama.com](https://ollama.com/download) and `ollama pull llama3.2`. The desktop app starts Ollama hidden when needed. |
| **Built-in model** (Smart ≈500 MB, Smarter ≈1 GB) | This device | One-time download, then offline. Uses the graphics card through WebGPU when available, otherwise the processor. Desktop keeps models in `%APPDATA%\Kula\ai-models` and runs them in a separate hidden process, so running out of memory can't close the editor. Needs roughly 1.5 GB (Smart) or 2.5 GB (Smarter) of free RAM. |
| **Online AI** | Google Gemini, OpenAI, Anthropic, OpenRouter, or a custom OpenAI-compatible URL | Bring your own key. Sends document text to that company. It asks once per document, and free Gemini keys let Google use your text, so don't use it for patient or private documents. |
| **Claude (Claude Code)** | Anthropic, through your Claude account | Desktop only. Hidden until Claude Desktop is connected through **AI Access** (AI Access on, and a Claude Desktop connection that has signed in at least once and hasn't expired) and [Claude Code](https://docs.anthropic.com/en/docs/claude-code) is installed to run it. If that connection goes away, AI Tools switches back to Auto and says why. No API key: the app runs `claude -p` hidden, with its tools and MCP servers turned off, in an empty temp folder, and streams the answer back. Pick Sonnet, Opus or Haiku in AI settings (**Test** checks it works). Sends document text to Anthropic and asks once per document, like Online AI. Used by AI Tools, Study and lecture notes. |
| **Quick** | This device | Instant, no download. Summaries pick key sentences with TextRank; Ask ranks passages with BM25. |

Change the engine any time from **Using: … · Change** or **AI settings** in the panel. **Auto** tries Ollama, then a downloaded built-in model, then Quick, and never uses Online AI or Claude unless you pick them. If Claude Code is missing or you're offline, a Claude request falls back to the built-in model, then Quick, and says so. On desktop, online keys are encrypted with the OS keychain (`safeStorage`) and requests go through the main process.

**Ollama on a PC from a tablet:** AI settings → Ollama → *Use Ollama running on another computer* has the setup steps (`OLLAMA_HOST=0.0.0.0`, a private-network firewall rule) and the warning that Ollama has no password.

## AI Access (connect Claude, ChatGPT, Cursor, Codex)

Desktop only. **Tools → AI Access** (or the sparkle button on Home) lets an AI app use the editor: read the open PDF and its pages, search, highlight and comment by quoting the text, read and edit `.md` notes, make `[[file.pdf#page=N]]` links, and copy a figure from a PDF page into a note (saved where Obsidian puts attachments, embedded as `![[name.png]]` with a link back to the page).

- **Connect an AI** creates a connection (Client ID + secret) and shows the steps for that app. Each connection has permission switches (read, write notes, annotate, pictures), optional folder limits and an expiry (never / 7 / 30 days). The secret can be shown again, copied, regenerated (the old one stops at once) or revoked. **Test connection** says in plain words what's wrong, such as an old secret.
- **What it can reach:** the folders pinned on Home, folders added in AI Access, and the Obsidian vaults around them, subfolders included. PDFs already open in a tab are also readable. **What AIs can reach** in AI Access lists each folder's top-level folders with a tick to skip any of them for every AI, plus **Skip a deeper folder…**; each connection also has its own **Skip folders…** list. Skipped folders are refused on read, write, search and file lookups.
- **Tools for notes:** `md_find_files` (by name, ranked like Ctrl+P), `md_search` (words), `md_grep` (exact text or regex, with context lines), `md_outline` (headings, block ids, frontmatter keys), `md_read` (one note or up to 20), `md_edit` / `md_append` / `md_replace_section` (pass the `mtimeMs` from a read as `expectMtime` so a note changed in between isn't overwritten). Paths can be full or relative to an allowed folder. `pdf_list_images` checks one page, a range, or the whole PDF and finds drawn diagrams as well as photos; `pdf_image_to_note` with `mode: "extract"` saves the PNG and returns the embed without changing the note. Searches cover up to 50,000 files and say `truncated` when they stop early; note text is cached until a file changes.
- **Errors** start with a code the AI can act on: `[not_found]`, `[not_allowed]`, `[stale]`, `[ambiguous]`, `[no_match]`, `[too_large]`, `[invalid]`, `[no_folders]`, `[paused]`, `[permission]`, `[editor]`, `[internal]`.
- **Safety:** the server only listens on `127.0.0.1` and refuses requests from web pages. Vault note writes are snapshotted into the note's `.journal` history (blobs) — browse and restore from **History & changes**, or via MCP `journal_history` / `journal_version` / `journal_undo`. Notes outside a vault still copy into `%APPDATA%\Kula\mcp-backups` for Undo. Changes show a toast with **Undo**, and AI highlights go through the normal undo and carry the AI's name as the author. If a note is open with unsaved edits, the change goes through the editor. The dot next to Save shows recent AI activity, and its menu pauses all access.
- **If the editor is closed:** Claude Code, Codex, Cursor, Claude Desktop, and ChatGPT's tunnel start it minimized through the stdio bridge, without taking focus. A client that only has the URL still needs Kula running.

| App | How |
| --- | --- |
| Claude Desktop / Claude Code | **Add to Claude Code** runs `claude mcp add --scope user --transport stdio` for you, for every project. The command is there to copy if you want to run it yourself. The Claude Desktop extension is still under that wizard, folded away. |
| Cursor | **Add to Cursor** writes `~/.cursor/mcp.json` (other servers in that file stay). Quit Cursor fully and open it again. |
| Codex | **Add to Codex** runs `codex mcp add` when the Codex CLI is installed, and otherwise writes `~/.codex/config.toml`. Restart Codex. |
| ChatGPT | OpenAI's Secure MCP Tunnel: run the shown `tunnel-client` commands, then add a Tunnel connector in ChatGPT. |
| Anything else | Streamable HTTP at `http://127.0.0.1:47821/mcp` with `Authorization: Bearer <secret>`. Stdio clients can run `mcp/stdio-bridge.cjs` with `ELECTRON_RUN_AS_NODE=1` and the app's exe, with `OPE_CLIENT_ID` / `OPE_SECRET` set. |

Code: `electron/mcpServer.cjs` (server, settings), `electron/mcpTools.cjs` (tools), `electron/mcpFiles.cjs` (notes, backups, attachments), `electron/mcpConnections.cjs` (keys), `mcp/stdio-bridge.cjs`, `js/mcp/` (editor side and the settings page). Tests: `node tests/ai-access-tests.mjs`. The Claude engine is `electron/claudeCodeHost.cjs` and `js/core/aiEngines/claude.js`; `node tests/claude-engine-tests.mjs` runs it against a fake CLI.

## Study mode

**More → Study** (or the Study toolbar tool, pinnable under *More tools → Customize*) opens a panel to the right of the PDF.

- **Generate:** pick pages (whole lecture, this page, a range, or pages not covered yet), question order (1st recall, 2nd explain, 3rd apply) and how many, and optionally type your own instructions ("clinical vignettes, focus on mechanisms"). It uses the engine chosen in AI Tools. **Study these** in AI Tools sends questions made there into the panel too.
- **Practice:** Due / Missed / New / All. Multiple-choice and true/false are marked when you tap an answer (keys A–D, T/F). Short answers: **Space** shows the answer, then **1** Missed or **2** Got it; **Enter** goes to the next card. The **p. 4** chip jumps to the page and marks the quote. Missed cards come back the same day; right answers move up a Leitner box (1, 3, 7, 21 days) until mastered.
- **Progress file:** everything saves to `<lecture> - Study.md` next to the PDF: an Obsidian note with properties (`type: study-log`, course tags), a progress callout, a Weak spots callout, every question with its answer, a `[[lecture.pdf#page=N]]` source link, and a dated session log. Edits and deletions you make in Obsidian are kept; the app merges instead of overwriting. Browser mode writes next to the PDF when it came from a pinned Home folder; otherwise it keeps the file in browser storage and offers **Download .md**.
- **Vault links:** when the PDF is inside an Obsidian vault (a folder with `.obsidian`), the study file links the course hub (`README.md` with `type: class-readme`), notes in the lecture's folder, and a **See:** note per question, picked from your topic, class and practice notes. The app never edits those notes. **See:** chips open a read-only preview in the panel (callouts, math, embeds and links work) with **Open in Obsidian**.
- Home shows **Study 5/12** (mastered / total) on PDFs that have a study file.

### Questions from several files

**Make questions** writes one question set from any mix of PDFs and notes in your pinned Home folders. Open it from Home (**+ New → Make questions from files…**, right-click one or more selected files, or right-click a folder for everything in it) or from the Study panel (**Several files…**, with the open PDF already picked).

- **Files:** search by name, filter PDFs / Notes, or **Add a folder…** (up to 40 files). Cloud-only files and existing `- Study.md` / `- Questions.md` files are left out. PDFs use their text layer or saved OCR; scanned PDFs without OCR are skipped with a note.
- **Questions:** how many, order, type, and how answers appear: hidden in a collapsed callout under each question, shown under each, or an answer key at the end.
- **Your instructions:** up to 600 characters in your own words, plus one-tap ideas (Step 1 vignettes, mechanisms, drugs, compare and contrast, harder, skip trivia). Quick (offline) can't follow them; any AI model can.
- **Output:** `<title> - Questions.md` (default title "First file + N more") in the folder you choose. It has properties (`type: question-set`, sources, instructions, engine), a Sources list with the pages used, and each question with its answer and a quote linked to its file and page (`[[lecture.pdf#page=N]]`) or note heading. It never overwrites; a second run saves as `… 2.md`. Text goes online only after the same once-per-file-set confirmation as AI Tools.

### Study from your own notes

Study can quiz you on practice questions that already live in your Markdown notes. Nothing is copied: the notes are read each time and never changed.

- **Open it:** the **Study** button in a note's header (main window or side pane), **Study this note** / **Study questions in this folder** on Home (right-click), or **+ New → Study from notes…**. No PDF is needed.
- **Choose the sources:** the **Questions from** bar at the top of Study lists where questions come from. **Change…** opens a picker with **Current screen** first (whatever is on screen right now; it follows you when you switch notes, or **Pin** it to one note), quick picks (notes linked to the PDF, practice-question notes, Study Journey notes, the lecture deck), a searchable list of your notes with how many questions each one has, **Add a folder…**, and saved sets. Sources can be mixed, switched off with a click, or removed.
- **What it reads:** numbered or `Q1:` questions with lettered choices (`* A. …`, `a) …`), an `Answer key: 1 B · 2 A …` line or key list/table, an "Answers and breakdown" section (stem, answer, why each wrong option is wrong, source flag), `**Q:**` / `**A:**` pairs, `> [!question]` callouts with a folded answer, `Front::Back` flashcards, and the `Step N:` recall prompts of Study Journey notes (only the questions, matched to their `Answers`). A note's "Look back" section gives each question its prompts and the notes to review.
- **Practicing:** the same Due / Missed / New / All modes and keys as the lecture deck (A-E or T/F, Space, 1 / 2, Enter). After you answer you see the explanation, **Why not C** for the option you picked, and the Look back prompts. The notes that explain the question open in a column to the left, with working `[[links]]`, headings, callouts, images and PDF page links; a miss opens the first one. Progress is kept per question in this browser, so editing a note doesn't reset it.
- **What it found:** a line under the sources says what the reader found in your notes ("✓ 10 questions · choices, answers, explanations, look back, 24 links"), or what is missing ("⚠ 2 questions · no answer for Q1, Q2"). Click it for a breakdown per note. Labels a note repeats in its explanations (a "Mnemonic:" or "Pitfall:" in every answer) become their own sections automatically. Choices can be bullets, lines, a table, or run together in a paragraph.
- Code: `js/core/mdQuiz.js` (parser), `js/core/quizSources.js` (sources, progress), `js/quizPanel.js`, `js/quizSourcePicker.js`, `js/referenceViewer.js`. Tests: `node tests/md-quiz-tests.mjs`, `node tests/quiz-sources-tests.mjs`.

## Packaging note

`dist/` is not committed and is the only build folder — `Open Kula.bat` creates and refreshes it. After changing source, run the launcher (or `npm run build:app`) so the `.pdf` default picks up the change. To become the Windows default PDF app, pick **Kula** for `.pdf` in Windows Settings (see `docs/default-pdf-opener-notes.md`). The app is also offered for `.md` and `.txt`; Windows only lets you make it their default yourself (Open with → Choose another app → Always). Markdown notes render cleaned up (hard-wrapped AI text rejoined, title lines as headings, `Label:` lead-ins bold), and **Tidy** writes that cleanup into the file so Obsidian shows it too. **AI format** asks a local model (Ollama or the downloaded built-in model, never an online service) where paragraphs should start and which short labels and key terms to bold. It only moves break points and adds or clears `**` markers, and the text is checked word-for-word before it's written. While you edit a Markdown note, spelling is underlined in red and grammar in blue; right-click a mark to apply a suggestion. Obvious typos are corrected when you type a space. Plain `.txt` notes get the system spellcheck menu and the same autocorrect. Use `npm run dist` if you also want the installer.

---

## Known issues
_From brain dump 2026-09-04. Mostly viewer-layer._
- [x] Adding text makes the page jump
- [x] Clicking a specific page in the left sidebar doesn't jump to that page
- [x] Page reorder doesn't work
- [x] PDF is stuck at the right of the screen — no way to scroll/pan further right
- [x] Closing the sidebar is glitchy, not smooth
- [x] Outline fails on most documents, especially large ones — and when it does work it generates far too many headers. **Model the outline on Chrome's.**
- [x] Sticker reveal: the uncovered (light) layer shouldn't have words on it
- [x] Copy-pasting images doesn't work

## Future development
- [x] **Local AI — keep and extend.** Explicitly liked; needs a little work
- [x] AI-generated questions from the document, selectable by order: 1st / 2nd / 3rd order
- [x] Notability-style study mode: quizzes and flashcards from AI-generated questions _(Study panel; see [Study mode](#study-mode). Tablet saving next to the PDF comes with the Syncthing step)_
- [ ] Auto-sticker PDFs and pages
- [x] Ship as the **default PDF editor on the laptop** — lives locally, no subscription _(plumbing + packaging harden; user still confirms in Windows Settings)_
- [ ] _Unresolved fragment from the same note: "raindrops on a dusty road" — sticker pack? texture? Needs clarification (Triage §1)_

## Shared component
The viewer core here is consumed by **Canvas PDF opener** and **Chat UI changer**'s PDF sidebar.
Quality bar is already set: Chrome-grade scroll and zoom. Extract to
`Organized/Projects/_Shared/PDF-Viewer/` before fixing viewer bugs a third time. See Triage §5①.
