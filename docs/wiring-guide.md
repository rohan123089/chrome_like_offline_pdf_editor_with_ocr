# Wiring guide

Read this before adding a PDF tool, an annotation type, or a page operation. Line numbers were checked on 2026-11-13 and will drift; search the function name.

The board (`js/board/`) is a separate surface. This guide is the PDF viewer.

## Tools

Toolbar buttons live in `chrome_like_offline_pdf_editor.html` (search `data-tool`). Each has `class="tool"` and `data-tool="<name>"`.

At boot, `js/app.js` binds every `.tool` button (`document.querySelectorAll(".tool")`, ~9671):

- `data-tool="shape"` opens the shape menu (`onShapeToolButtonClick`).
- Every other button calls `setCurrentTool(button.dataset.tool)`.

`setCurrentTool` (~2219) stores the name on `state.tool`, marks the matching button `.active`, and updates the pointer mode. Passing `"arrow"` or `"ellipse"` stores `state.shapeKind` and sets the tool to `"shape"`.

Current `data-tool` values: `select`, `text`, `note`, `changetext`, `highlight`, `redact`, `snip`, `sticker`, `draw`, `shape`, `erase`, `image`, `signature`, `formtext`, `formcheck`, `sigfield`.

A new tool needs a button, a branch in `setCurrentTool` if it needs a status hint or pointer mode (`applyPointerMode`, ~2273), and a gesture handler below. `snip` copies an image; it does not create an annotation.

## From a gesture to memory

`state.annotations` (`js/app.js` ~269) is the in-memory model. Records are page points at scale 1, y down (pdf.js viewport). `js/validation.js` `cleanAnnotation` is the allow-list of types. A type missing from that set is dropped.

Pointer down on a page overlay is `handleOverlayDown` (~4962). Click-to-place is `handleOverlayClick` (~4325).

| Tool | What it does | Stored `type` |
|---|---|---|
| text, note, signature, image | `addTextAt` / `addNoteAt` / `addSignatureAt` / `addImageAt` via `executeCommand({ type: "add" })` | same name |
| highlight, changetext | selection → `addHighlightsFromSelection` / the change-text path (~4358, ~4440) | `highlight` or `changetext` |
| draw | stroke in `handleOverlayDown` (~5073) | `drawing` |
| shape | `shapeDrawingFromDrag` in `js/core/inkTools.js` | `drawing` (points of that shape) |
| redact, sticker, formtext, formcheck, sigfield | `beginDragRectAnnotation` | same name |
| erase | `beginEraseGesture` mutates or deletes | — |

`executeCommand` (~1577) pushes history, runs `cleanAnnotation`, then `scheduleRenderAnnotations`. Ink and shapes also mutate the record during the drag and call `noteAnnotationsChanged` (~1469) when the gesture ends.

`noteAnnotationsChanged` → `markDirty` → `noteDocumentEdited`:

1. After 400 ms, `writeAnnotationJournal` writes the annotation project to localStorage through `js/home/notesStore.js` (`chromeLikePdf.project.<docId>`). That is the crash journal, not the vault `.journal/` AI log.
2. `docSave.schedule()` (`js/core/saveController.js`) autosaves the PDF. Debounce 1.5 s, cap 5 s.

Empty `text`, `note`, and `changetext` boxes are omitted from the file by `annotationsForFile` (~7893).

## Onto disk and back

`js/core/annotPdf.js` is the only PDF annotation codec.

**Write.** `writeOpeFile` (~282) loads the base bytes (the PDF with our annotations already stripped) and adds one real annotation per record. Each gets `/NM` `ope:<id>` and `/OPEData` (the record as JSON, including `_viewRotation`). The doc id is `/OPEDocId` in the Info dictionary. The study deck is the attachment `ope-study.json`. Linked notes are `ope-links.json`. `flatten: true` bakes appearances into page content instead (`buildAnnotatedPdfBytes`).

**Read.** `readOpeFile` (~719) returns `{ docId, annotations, studyDeck, links, baseBytes, opeCount, unreadableIds }`. `baseBytes` is the file with our annotations removed, so the viewer does not draw them twice. Annotations whose `/NM` is ours but whose `/OPEData` will not parse stay on the page (`unreadableIds`) and are not replayed from the journal.

`js/core/saveEngine.js` runs that work off the main thread. `js/workers/saveWorker.js` handles four ops: `build` → `writeOpeFile`, `open` → `readOpeFile`, `pagePlan` → `rewritePdfPages`, `warm`. If the worker fails to load, the same calls run on the main thread.

Save path for the open file:

1. `saveDocumentToFile` (~7954), called only by `docSave`.
2. `buildCurrentFileBytes` (~7915) waits for in-flight page edits, then `buildPdfFile` (`saveEngine.js` ~138) with `annotationsForFile()`, `state.docId`, the embedded study deck, `state.embeddedLinks`, and the outline.
3. Electron writes with `writePdfAtomic` when `state.pdfSourcePath` is set. Otherwise the File System Access handle is used. Encrypted files are blocked (`state.saveBlocked`).

Open path (`openPdfFromArrayBuffer`, ~8680):

1. `openPdfFile` (`saveEngine.js` ~186).
2. The screen renders `baseBytes` when present, otherwise the original bytes.
3. `applyProjectAnnotationsQuiet` (~7315) loads either the file's annotations or the localStorage journal when `pendingDisk` is newer than the file mtime (~8798).

Adding a type means: allow it in `cleanAnnotation`, draw it in `renderAnnotations` (~2617), and teach `writeOpeFile` / `readOpeFile` the subtype and `/OPEData` round-trip. Do not invent a second sidecar as the source of truth. Annotations are embedded.

## Page operations (Doc Ops)

Two different paths. Do not mix them.

**Edits to the open document** go through `applyPageEdit` (`js/app.js` ~3612). Callers pass `build(numPages)` which returns a plan. `js/core/pagePlan.js` builds plans: `{ from: oldPageNumber, rotate?: deg }` or `{ blank: [width, height] }`. A second entry with the same `from` is a copy.

`applyPageEdit` remaps annotations, the study deck, and the screen immediately (`remapPageState` ~3557), queues the plan, and `drainPageEdits` (~3655) calls `rewritePages` (`saveEngine.js` ~177) → worker op `pagePlan` → `rewritePdfPages`. Then `swapInPageBytes` replaces the pdf.js document without a reload.

Open-document buttons (reorder, delete, rotate, duplicate, insert) in the Doc Ops modal (~9987 and the `docOps*Apply` handlers) use this path. Sidebar page moves call `planMovePage` the same way (~3791).

**A new file that leaves the open document alone** uses `js/core/docOps.js` (`mergePdfs`, `deletePages`, `appendPdfsToBase`, page numbers, Bates, and the rest) and downloads the result. Those functions do not update `state.annotations`. An insert-into-the-open-file feature belongs on `applyPageEdit` + `pagePlan.js`, not a second writer in `docOps.js`.

`buildAnnotatedPdfBytes` (~7607) is export-only (flattened copy, optional sticker mode, secure-redact burn). It is not the autosave path.
