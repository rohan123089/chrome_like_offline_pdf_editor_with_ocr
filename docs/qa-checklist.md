# Reliability QA Checklist

Run this checklist against at least three PDFs:
- Digital text PDF
- Scanned image PDF
- Mixed-content PDF

## Smoke Flow
1. Open PDF and verify pages/thumbnails render.
2. Add text, note, highlight, drawing, signature, and a study sticker (click to reveal/cover).
3. Move/resize annotations and confirm bounds stay valid.
4. Undo/redo through several actions.
5. Save editable project, reload page, and verify annotations are restored.
6. Export `.json`, re-import it, and validate no corruption warnings for same fingerprint.
7. Export annotated PDF — when stickers exist, choose covers / reveal / omit — and verify outcome.
8. Secure Redact a region, export, and confirm underlying text is not recoverable from that page.
9. Desktop: Connect Google Drive via Account (loopback OAuth) and save/open a file.

## Tablet / phone / PWA
1. Open the hosted HTTPS URL on Android Chrome and iPad Safari (narrow + landscape if possible).
2. Confirm body classes / layout: sidebar is a drawer; hamburger opens/closes it; backdrop dismisses.
3. Pinch-zoom the viewer; confirm zoom settles sharply and annotations stay aligned. Draw with one finger while pinch still zooms with two.
4. Desktop/browser: Ctrl/Cmd+wheel zoom stays centered near the cursor.
5. Install / Add to Home Screen; relaunch as standalone and open a PDF from Drive.
6. Trigger OCR All on a multi-page scan and medium/high compress — confirm the “prefer desktop” prompt appears on tablet profiles; cancel path leaves the doc unchanged.
7. Presentation mode shows the floating exit control on touch devices.
8. Confirm Set as Default PDF is hidden outside Electron; Save As… only on desktop.

## HTML → PDF
1. Open / drop a simple `.html` file; confirm it converts and opens as a PDF in the editor.
2. Convert modal → HTML → PDF → Download and Open in editor.
3. Add an annotation and export; confirm the PDF downloads.
4. Desktop: More → Open PDF / HTML picks `.html` via the native dialog and converts.

## Board as infinite paper (Feel vs OneNote)

Board mode is one camera over infinite paper — **not** nested column scrollers.

### Feel vs OneNote (must pass on packaged Electron)
1. Drag-pan a 2-PDF board for 5s — no stutter, no ink lag, no layout jump.
2. Scroll wheel moves the board up/down (Shift+scroll sideways); Ctrl+scroll under a note zooms and the note stays under the cursor.
3. Switch Draw → Hand → Draw — zero accidental strokes while panning (Space or Hand tool).
4. Zoom to 25%, pan across both PDFs — still responsive.
5. Zoom to 250% on a page — text re-sharpens once motion stops (not a blurry upscale).
6. Pan far up/left of the first PDF — dot grid continues; paste/draw there lands under the cursor.
7. Touch: one finger in Select pans (items/title bars still drag); two fingers pinch; Draw on a page with a finger draws.

### Save = same as PDF
1. New Board → add 2 PDFs → edit → **Save** (same `#saveAsPdfBtn`).
2. Electron with known path: Save overwrites `boardSourcePath` with a concatenated PDF.
3. No path / browser: Download or Save As picker — identical to single-doc; the second Save in the same browser session writes in place (no picker).
4. Drive sync is background only — Save must not require Drive; Drive autosave never pops a Google sign-in.
5. Reopen the saved file as a normal PDF in single-doc mode; re-enter Board restores layout from session/`board.json`.
6. Board PDF fidelity: redacted text is gone (not just covered), images/signatures appear, form fields stay fillable, non-Latin text doesn't abort the save; freeform paper items appear on a final "paper" page. **Download** produces the same file.

### Drop / paste
- Drop 3 PDFs at once → all 3 land side by side. Paste an image before moving the mouse → lands mid-screen.

### Controls
- **Scroll** moves the board (Shift+scroll = sideways) · **Ctrl+scroll** / trackpad pinch = cursor-anchored zoom · **+/−** keys or toolbar buttons zoom
- **H** Hand · **V** Select · **Space** temporary drag-pan · **0** Fit all
- PDF objects: drag title chrome to move (snap to dot grid; Shift disables); corner resize
- No inner `overflow:auto` on PDF page stacks — camera reaches lower pages

### Session / migrate
1. Cold: New Board → 2 PDFs → zoom out → pan → draw beside → reload → layout + ink + camera restored
2. v1 column session (`widthFrac`) migrates once to free objects on load

## Study from notes
1. Open a practice-question note, press **Study** in its header: the Study panel opens (no PDF needed), **Questions from** shows *Current screen*, and the quiz fills the panel with a references column on the left.
2. Answer a multiple-choice question wrong: the explanation, **Why not X** and the Look back prompts appear; the first linked note opens on the left; a `[[link]]` inside it opens as a new tab; **This note** scrolls to the question.
3. Space / 1 / 2 / Enter / A-E / T-F work; Esc closes Study; the `.md` file on disk is unchanged afterwards.
4. **Change…**: pick two notes and a folder; counts show per note; **Save set**, reopen, **Use set**. Toggle a chip off, remove another.
5. **Current screen** follows when you switch notes or close the note; **Pin** locks it to one note.
6. A Study Journey note gives only its recall prompts (e.g. Step 9 / Step 10), each with its answer, grouped by Part.
7. With a PDF open and a deck made, deck questions and note questions mix; deck answers still save to `<lecture> - Study.md`.
8. On Home (no PDF): right-click a note → **Study this note**; right-click a folder → **Study questions in this folder**; **+ New → Study from notes…**.
