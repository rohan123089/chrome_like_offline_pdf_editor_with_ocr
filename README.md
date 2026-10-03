## Status: 🟡 active
_Last updated: 2026-09-02_

**One-line:** Local/offline PDF editor — annotations, Google Drive sync, OCR, tablet-ready PWA shell. Code lives inside the vault deliberately (not `C:\Projects`) to avoid disturbing Cursor's working setup.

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

**Not built / known issues:**
- Relationship to the separate `Canvas PDF opener` (CanvasVault) project in `C:\Projects` is
  flagged but not confirmed — they're structurally different tools, not the same project
- Cursor↔vault bridge pattern (piloted on Shelf) not yet set up here

**Next steps:**
- [ ] Feel QA on packaged Electron (see `docs/qa-checklist.md` Board section)
- [ ] Obsidian open/Save single-PDF track (reuse Electron overwrite helpers)
- [ ] Confirm/deny the CanvasVault relationship

---

<!-- Existing README/setup content goes below this line -->

# Offline PDF Editor

Local / offline PDF editor with annotations, Google Drive sync, OCR, and a tablet-ready PWA shell.

**Repo:** https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr

## Quick start (from GitHub)

```bat
git clone https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr.git
cd chrome_like_offline_pdf_editor_with_ocr
```

### Easiest on Windows

Double-click **`Open PDF Editor.bat`** — the only launcher. Each run it:

1. `npm install` (first run only)
2. Rebuilds `dist\win-unpacked\Offline PDF Editor.exe` if any packaged source is newer than the build
3. Points the Windows `.pdf` registration at that exe (so double-clicking a PDF opens the newest build)
4. Launches the exe

### Browser (no Electron)

Double-click **`Start-Web.bat`** (needs Python or Node), then open:

`http://localhost:8080/chrome_like_offline_pdf_editor.html`

Or from a terminal:

```bat
npm install
npm run web
```

### Phone / tablet — install from GitHub

Two install paths (both automated on push to `main`):

#### 1) APK (recommended on Android tablets)

1. Open **[Releases](https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr/releases)** on the tablet (sign into GitHub if the repo is private)
2. Tap **Offline-PDF-Editor.apk** → install (allow “unknown apps” / this browser if asked)
3. Or: GitHub → Actions → **Build APK** → **Run workflow**

Drive sync still works inside the APK once you Connect Drive.

#### 2) PWA (browser → Add to Home screen)

After Pages is live:

`https://rohan123089.github.io/chrome_like_offline_pdf_editor_with_ocr/`

Chrome/Edge on Android: open that URL → menu → **Install app** / **Add to Home screen**.

> **Private repo note:** Pages was enabled in workflow files, but this repo’s Free plan **cannot** host GitHub Pages while private (API: plan does not support Pages). To get the PWA install URL: make the repo **public**, or upgrade to Pro. Until then, use the **APK** from Releases.

You do **not** need a custom host for Drive sync — PDFs live in your Drive folder either way. See [docs/cloud-sync-setup.md](docs/cloud-sync-setup.md) for OAuth origins / redirect URIs (add the Pages URL if you use the PWA).

## Commands

| Command | What it does |
|--------|----------------|
| `Open PDF Editor.bat` | Install deps if needed, rebuild if stale, register `.pdf`, launch |
| `Start-Web.bat` | Static HTTP server + open browser |
| `npm run build:app` | Same rebuild + register as the launcher, without opening the app |
| `npm start` | Electron against current source (dev only; not what `.pdf` opens) |
| `npm run web` | Serve static app on port 8080 |
| `npm run dist` | Build Windows installer + unpacked exe |
| `npm run prepare:www` | Copy static app into `www/` (Capacitor / Pages) |
| `npm run cap:sync` | Prepare www + sync Capacitor Android project |
| `npm test` | Run in-browser test suites |

## Google Drive sync

No database: PDFs live in **your** Drive folder `Offline PDF Editor`.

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
| **Built-in model** (Smart ≈500 MB, Smarter ≈1 GB) | This device | One-time download, then offline. Uses the graphics card through WebGPU when available, otherwise the processor. Desktop keeps models in `%APPDATA%\Offline PDF Editor\ai-models` and runs them in a separate hidden process, so running out of memory can't close the editor. Needs roughly 1.5 GB (Smart) or 2.5 GB (Smarter) of free RAM. |
| **Online AI** | Google Gemini, OpenAI, Anthropic, OpenRouter, or a custom OpenAI-compatible URL | Bring your own key. Sends document text to that company. It asks once per document, and free Gemini keys let Google use your text, so don't use it for patient or private documents. |
| **Quick** | This device | Instant, no download. Summaries pick key sentences with TextRank; Ask ranks passages with BM25. |

Change the engine any time from **Using: … · Change** or **AI settings** in the panel. **Auto** tries Ollama, then a downloaded built-in model, then Quick, and never uses Online AI unless you pick it. On desktop, online keys are encrypted with the OS keychain (`safeStorage`) and requests go through the main process.

**Ollama on a PC from a tablet:** AI settings → Ollama → *Use Ollama running on another computer* has the setup steps (`OLLAMA_HOST=0.0.0.0`, a private-network firewall rule) and the warning that Ollama has no password. The Android app reaches `http://` addresses through Capacitor's native HTTP (answers arrive in one piece rather than streaming); `scripts/android-network-config.cjs` allows that cleartext traffic and runs after `cap add` / `cap sync` locally and in CI.

## Study mode

**More → Study** (or the Study toolbar tool, pinnable under *More tools → Customize*) opens a panel to the right of the PDF.

- **Generate:** pick pages (whole lecture, this page, a range, or pages not covered yet), question order (1st recall, 2nd explain, 3rd apply) and how many. It uses the engine chosen in AI Tools. **Study these** in AI Tools sends questions made there into the panel too.
- **Practice:** Due / Missed / New / All. Multiple-choice and true/false are marked when you tap an answer (keys A–D, T/F). Short answers: **Space** shows the answer, then **1** Missed or **2** Got it; **Enter** goes to the next card. The **p. 4** chip jumps to the page and marks the quote. Missed cards come back the same day; right answers move up a Leitner box (1, 3, 7, 21 days) until mastered.
- **Progress file:** everything saves to `<lecture> - Study.md` next to the PDF: an Obsidian note with properties (`type: study-log`, course tags), a progress callout, a Weak spots callout, every question with its answer, a `[[lecture.pdf#page=N]]` source link, and a dated session log. Edits and deletions you make in Obsidian are kept; the app merges instead of overwriting. Browser mode writes next to the PDF when it came from a pinned Home folder; otherwise it keeps the file in browser storage and offers **Download .md**.
- **Vault links:** when the PDF is inside an Obsidian vault (a folder with `.obsidian`), the study file links the course hub (`README.md` with `type: class-readme`), notes in the lecture's folder, and a **See:** note per question, picked from your topic, class and practice notes. The app never edits those notes. **See:** chips open a read-only preview in the panel (callouts, math, embeds and links work) with **Open in Obsidian**.
- Home shows **Study 5/12** (mastered / total) on PDFs that have a study file.

## Packaging note

`dist/` is not committed and is the only build folder — `Open PDF Editor.bat` creates and refreshes it. After changing source, run the launcher (or `npm run build:app`) so the `.pdf` default picks up the change. To become the Windows default PDF app, pick **Offline PDF Editor** for `.pdf` in Windows Settings (see `docs/default-pdf-opener-notes.md`). The app is also offered for `.md` and `.txt`; Windows only lets you make it their default yourself (Open with → Choose another app → Always). Markdown notes render cleaned up (hard-wrapped AI text rejoined, title lines as headings, `Label:` lead-ins bold), and **Tidy** writes that cleanup into the file so Obsidian shows it too. **AI paragraphs** asks a local model (Ollama or the downloaded built-in model, never an online service) where paragraphs should start; it only moves break points, and the text is checked word-for-word before it's written. Use `npm run dist` if you also want the installer.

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
