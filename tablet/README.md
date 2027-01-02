# Kula Desk — native Android (Kotlin)

Native tablet rewrite of the web/Electron editor in the parent folder (this is `tablet/` in the
same repo). Goal: full feature parity, with native low-latency pen input as the reason for the rewrite.

- Package: `com.rohanw.pdfeditor`. The old Capacitor web shell (`com.rohanw.chromepdfeditor`) is
  retired; uninstall it once this app is on the tablet.
- Stack: Kotlin 2.4 (AGP built-in Kotlin), Jetpack Compose, minSdk 29, compileSdk 37, AGP 9.4.1,
  Gradle 9.8.0, JDK 17+. PDFium (`io.legere:pdfiumandroid`) renders; PdfBox-Android writes;
  `androidx.ink` draws live strokes; ML Kit does OCR.

Items marked "untested" compile but haven't been run on a pen tablet yet.

## Build and run

```powershell
.\gradlew.bat assembleDebug
# APK: app\build\outputs\apk\debug\app-debug.apk
.\gradlew.bat installDebug   # with the tablet plugged in and USB debugging on
```

Or open this folder in Android Studio and press Run.

GitHub builds a signed release APK on every push that touches `tablet/` (`.github/workflows/build-tablet-apk.yml`)
and puts it on the fixed **Tablet app (Android)** release (`tablet-latest`) as `PDF-Editor-Tablet-Android.apk`.
CI and local builds are signed with the same key (this PC's `~/.android/debug.keystore`, stored as the
`KEYSTORE` secret), and `versionCode` is the repo's commit count, so either one installs over the other
with the app's data kept. Never uninstall to get past an install error: that wipes boards, study decks,
the journal, the OCR cache and the Syncthing identity.

## Compatibility rule

Files must round-trip with the desktop app. Annotations are saved the way `js/core/annotPdf.js`
does it: real PDF annotations with an appearance stream, `/NM (ope:<id>)`, the editor record as
JSON in `/OPEData`, `/OPEDocId` in the Info dictionary, the study deck as the `ope-study.json`
attachment, and no object streams. Records use "view space" (page points at scale 1, page rotation
applied, y down). Port that file's logic before any tool that saves.

The sync plan (`Projects/_Shared/Device-Sync/Shared-Sync-Engine.md`, "Annotations inside the PDF")
adds the whole editable project as the attachment `ope-annotations.json`, with `updatedAt` per
annotation for conflict merges. Follow that note once the desktop side ships it; its Contract is
frozen, so format changes go through the note first.

## Parity checklist

Tick with the date when a feature matches the web app. The web source is listed for each item.

### 1. Viewer core
- [x] Open a PDF from the picker or another app; scroll pages (2026-09-30)
- [x] Rendering engine: PDFium, which draws existing annotations and gives text boxes (2026-09-30)
- [x] Pinch zoom, double-tap zoom, sharp re-render after zoom settles (2026-09-30, untested)
- [x] Tiled rendering for very high zoom: past the 24 MP whole-page cap, the visible area is
  rendered again at full resolution on top — `pdfium/tileCache.js` (2026-09-30, untested)
- [x] Virtualized page list, page jump, thumbnails sidebar, links — `virtualizationController.js`, `navigation.js` (2026-09-30, untested)
- [x] Outline / bookmarks — `outline.js` (2026-09-30, untested)
- [x] Text selection (long-press, drag handles), copy, find in document — `viewerCore/`, `viewerUx.js` (2026-09-30, untested)
- [x] Password-protected PDFs (2026-09-30)
- [x] Tablet layout: black floating tool bar (drag by the grip to dock on any edge or float; tap the
  active tool for its options; collapses to a colour dot; position remembered), 44 dp top bar,
  pages/outline as a drawer (Menu button or finger swipe from the left edge, closes after picking
  a page), Study panel 340 dp in portrait (2026-10-04, untested on the tablet)
- [x] Desktop look: `ui/theme/Theme.kt` mirrors `theme.css` (cream/terracotta light and dark,
  bundled Figtree + Caprasimo, pill shapes, outline icons); top bar with Home › file breadcrumb and
  save pill; floating bar in the desktop's #141414 with the active tool in terracotta; drawer as the
  desktop sidebar card; Home rebuilt like `#homeBrowser` (places list, search pill, New menu, card
  grid, details pane at ≥1000 dp, folder tints from the same `folderHue` hash) (2026-10-07, untested on the tablet)

### 2. Pen and ink (the reason for going native)
- [x] Low-latency front-buffered strokes + motion prediction (2026-09-30, untested)
- [x] Pressure and tilt width, palm rejection, pen never pinch-zooms (2026-09-30, untested)
- [x] Partial (split) eraser, whole-stroke eraser (2026-09-30, untested)
- [x] S Pen side button and eraser end (2026-09-30, untested)
- [x] Shapes: line, arrow, rectangle, ellipse, star and the rest of `SHAPE_KINDS` (2026-09-30, untested)
- [x] Undo / redo command history (2026-09-30)
- [x] Palm rejection while the pen hovers (fingers on the page are ignored before the tip lands) (2026-10-03, untested)
- [x] Hover preview: eraser ring at its real size, pen/highlighter dot in the current colour (2026-10-03, untested)
- [x] Eraser size slider (2026-10-03, untested)
- [x] Favourite pens (save the current pen, tap to switch, long-press to remove) (2026-10-03, untested)
- [x] Editable colour palettes per tool (add with picker, long-press to remove) (2026-10-03, untested)
- [x] Tool settings remembered across launches; pen and highlighter keep separate colours (2026-10-03, untested)

### 3. Annotation tools
- [x] Select / move / resize / delete / duplicate / recolour / bring to front (2026-09-30, untested)
- [x] Lasso select: freehand loop picks ink and items, drag inside the box to move them all (2026-10-03, untested)
- [x] Text box, sticky note, change text (cover and replace) (2026-09-30, untested)
- [x] Text boxes move and resize: grip and corner knob while editing; pen drag on a box with the text tools (2026-10-03, untested)
- [x] Highlight (text-aware snap and freeform) (2026-09-30, untested)
- [x] Image, signature (draw and reuse) (2026-09-30, untested)
- [x] Study sticker (cover, tap to reveal) (2026-09-30, untested)
- [x] Form text, checkbox, signature field (editor-style records, not real AcroForm fields) (2026-09-30, untested)
- [x] Real AcroForm fields: text, check box, radio, list/combo; values are written into the PDF
  and undoable (2026-09-30, untested). Signature fields and push buttons are skipped.

### 4. Saving
- [x] Read and write the `annotPdf.js` format (see Compatibility rule) (2026-09-30, untested against desktop files)
- [x] Save, Save as, save back to the original file through the system picker (2026-09-30)
- [x] Autosave journal: unsaved changes survive the app being killed; restored on reopen (2026-09-30, untested)
- [x] Secure redaction (burn pages so content is removed) — `core/secureRedact.js` (2026-09-30, untested)

### 5. Page and document operations — `core/docOps.js`
- [x] Merge, append, split by ranges, split into single pages, save pages as new PDF (2026-09-30, untested)
- [x] Reorder, rotate, insert blank, delete, duplicate pages — all undoable (2026-09-30, untested)
- [x] Page numbers, Bates numbers (2026-09-30, untested)

### 6. Conversion and compare
- [x] PDF to images, images to PDF — `core/conversion.js` (2026-09-30, untested)
- [x] Markdown to PDF, HTML to PDF (2026-09-30, untested; HTML goes through the system print dialog's "Save as PDF")
- [x] Visual compare of two PDFs — `core/compare.js` (2026-09-30, untested)

### 7. OCR and search
- [x] On-device OCR with ML Kit Text Recognition; word boxes normalised like the shared contract,
  cached privately in contract format under `files/ocr/v1/` — `ocr.js` (2026-09-30, untested)
- [x] Auto-OCR of sparse pages (fewer than 25 non-space characters) (2026-09-30, untested)
- [x] Search across OCR text in the document (2026-09-30, untested)
- [x] Search across the library — `home/textIndex.js` (2026-09-30, untested). Files are indexed
  when opened; "Index for search" in the library indexes the rest.
- [x] Save as searchable PDF (invisible text layer) (2026-09-30, untested)
- [ ] Optional: handwriting to text (ML Kit Digital Ink)

- [ ] Read the PC's OCR results from the Syncthing `ocr-mirror` folder by file hash, before running
  OCR locally (`Projects/_Shared/Shared-OCR-Cache.md`, "Device mirror")

### 7b. Device sync — `Projects/_Shared/Device-Sync/Shared-Sync-Engine.md`
- [ ] Bundled Syncthing engine as a foreground service (the note currently plans this as a Capacitor
  plugin; in the native app it is ordinary Kotlin)
- [x] Pairing by the PC's one QR (Settings, Sync & devices, Pair a device): Sync screen, Scan the PC's QR code adds the PC and auto-accepts the vault folder (needs the PC's Accept tap). Not run on a device yet.
- [ ] Conflict dialog, auto-save in synced folders

### 8. Home library — `home/`
- [x] Recent files, thumbnails, file stats (2026-09-30, untested)
- [x] Folders: add any folder through the system picker; browse nested folders natively (folder cards + breadcrumbs), PDFs at the current level (2026-11-29)
- [x] Quick open (filter box) (2026-09-30, untested)
- [x] Quick look preview (long-press a file) (2026-09-30, untested)
- [x] Per-file notes (2026-09-30, untested)

### 9. Study
- [x] Study panel and decks: create, grade, due queue, stats — `studyPanel.js`, `core/studyDeck.js` (2026-09-30, untested).
  There's no `<lecture> - Study.md` next to the PDF on Android: the deck lives in app storage, goes
  into the PDF on save, and can be exported as `.md`. When both exist, the tablet copy wins (no merge).
- [x] Deck stored as the `ope-study.json` attachment, same format as desktop (2026-09-30, untested)

### 10. Board (infinite canvas) — `board/`
- [x] Board canvas, camera (pinch/pan, fit all), PDF objects (move, resize, remove), pen,
  highlighter, eraser, text, sticky notes, images, undo/redo (2026-09-30, untested). Strokes that
  start on a page go on that page; elsewhere they go on the paper. No clipboard paste yet.
- [x] Boards saved on the tablet (`files/boards/<id>/`, same JSON shape as the desktop's
  `snapshotBoard`), list/rename/delete, export to one PDF (2026-09-30, untested)

### 11. AI
- [x] AI panel and prompts — `aiPanel.js`, `core/aiPrompts.js` (2026-09-30, untested)
- [x] Engines: Quick (offline), Ollama over Wi-Fi, online with your own key — `core/aiEngines/`
  (2026-09-30, untested). The browser built-in model isn't portable. Ollama on the PC needs
  `OLLAMA_HOST=0.0.0.0` and port 11434 open in the firewall.

### 12. Integrations
- [x] Google Drive browse, open, save back — `core/googleDrive.js` (2026-09-30): covered by the
  system file picker, where the Drive app shows up; Save writes back through it. No in-app Drive API.
- [x] Note Reading (`.md` / `.txt`) — `note/MarkdownHtml.kt`, `ui/NoteScreen.kt`, `note/NoteViewModel.kt`
  (2026-11-30). Home folder scan includes notes; open → WebView Reading (lightweight Obsidian-ish
  HTML). Wikilinks resolve by basename under the same library tree; `[[pdf#page=N]]` opens the PDF
  editor. Not full Obsidian parity (no Live/Word/Source, Dataview, KaTeX/Mermaid).
- [x] Kula-only note ink — `note/NoteInkStore.kt` under `filesDir/note-ink/` (2026-11-30). Off / Show /
  Draw on the Reading surface; strokes never touch the `.md` file. Stylus draws; finger scrolls.
- [ ] Full Obsidian markdown parity + vault links — desktop `core/obsidianMarkdown.js` /
  `core/vaultLinks.js`. Study cards still show linked note names as plain text for now.
- [x] Account sync — `core/accountSync.js`: not ported; the desktop version is a mock with no server.
- [x] Phone companion drawing pad — `phoneCompanion.js`: not needed; the tablet has the pen.
