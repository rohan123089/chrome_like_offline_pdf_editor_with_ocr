# Borrowed parts

| Part | Source | License | Where | Notes |
|---|---|---|---|---|
| SheetJS Community Edition | https://cdn.sheetjs.com/xlsx-0.20.3 / npm `xlsx` | Apache-2.0 | `node_modules/xlsx`, vendored `libs/xlsx.full.min.js` + `libs/xlsx.mjs` | Reading old `.xls` / `.ods`, and the look-only sheet view in the web build (`js/core/sheetWorkbook.js`). Not used to save `.xlsx`: it drops formatting. |
| mammoth | npm `mammoth` | BSD-2-Clause | `libs/mammoth.browser.js` | `.docx` → markdown (Locked #20 preview path) |
| pptx-vanilla-viewer | npm `pptx-vanilla-viewer` | Apache-2.0 | `libs/pptx-vanilla-viewer.mjs` + `.css` (esbuild bundle) | P5 F2 slide view; `googleFonts: false` for offline |
| docx-preview | npm `docx-preview` | MIT | `libs/docx-preview.mjs` (esbuild + jszip) | High-fidelity Word Quick Look; mammoth kept for Save as `.md` |
| docx-editor 2.47.0 | npm `@docx-editor.dev/react`, `core`, `fonts` ([eigenpal/docx-editor](https://github.com/eigenpal/docx-editor)) | Apache-2.0 (fonts: OFL and similar, see `libs/office/font-licenses`) | `scripts/office-editors/word.jsx` → `libs/word-editor.mjs` + `.css`, `libs/office/` | Word editing (`js/viewers/wordEditor.js`). **Don't add `pro`, `editor-api`, `docx-to-pdf` or `telemetry`:** same repo, not open source. Don't read or copy from them either. Comments, tracked changes and chart drawing are Kula's own code, plugged into the free core's public slots: `scripts/office-editors/reviewModule.js`, `scripts/office-editors/chartRenderer.js`, `js/viewers/wordReview.js`, `js/core/chartDraw.js`. |
| IronCalc 0.10.0 | npm `@ironcalc/workbook`, `@ironcalc/wasm-xlsx` ([ironcalc/IronCalc](https://github.com/ironcalc/IronCalc)) | MIT OR Apache-2.0 | `scripts/office-editors/sheet.jsx` → `libs/sheet-editor.mjs` + `.css` | Excel editing (`js/viewers/sheetEditor.js`). Its own export drops charts, pictures, comments and dropdowns, so saves go through `js/core/xlsxPatch.js`. |
| React 19, fflate | npm `react`, `react-dom`, `fflate` | MIT | bundled inside the two editors | Only the editors use React; Kula's own screens don't. Notices: `libs/office/LICENSES.txt` |
