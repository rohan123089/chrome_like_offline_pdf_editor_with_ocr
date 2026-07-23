# Reliability QA Checklist

Run this checklist against at least three PDFs:
- Digital text PDF
- Scanned image PDF
- Mixed-content PDF

## Smoke Flow
1. Open PDF and verify pages/thumbnails render.
2. Add text, note, highlight, drawing, and signature.
3. Move/resize annotations and confirm bounds stay valid.
4. Undo/redo through several actions.
5. Save editable project, reload page, and verify annotations are restored.
6. Export `.json`, re-import it, and validate no corruption warnings for same fingerprint.
7. Export annotated PDF and verify the exported file includes the overlays.

## Failure/Recovery Checks
1. Import malformed JSON and verify an actionable status message appears.
2. Trigger export without loaded PDF and verify guarded alert.
3. Confirm OCR buttons are disabled with explanatory tooltip when OCR engines are unavailable.
4. Confirm search gracefully handles no matches.
