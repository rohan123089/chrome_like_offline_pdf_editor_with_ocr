# Full Feature-Parity Validation

## Manual Validation Matrix

- Editor/annotation: text, note, highlight, draw, signature placement/edit/delete.
- Page/document ops: merge, split, reorder, page numbers, duplicate pages, delete pages.
- Conversion suite: PDF->images, images->PDF, cloud adapter error handling.
- Security/compression: encrypted open prompt path, compression low/medium/high outputs.
- AI module: consent gating, summarize, explain selection, translate selection.
- Account/cloud mock: sign-in, save to cloud, offline queue, flush queue.
- Quality: high-DPI render quality, two-page anchor preservation, drag-drop open.

## Automated Smoke

- `tests/core-modules-tests.html` verifies AI helpers, feature flags, and account mock behavior.
- `tests/reliability-tests.html` remains available for baseline reliability checks.
