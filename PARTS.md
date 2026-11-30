# Borrowed parts

| Part | Source | License | Where | Notes |
|---|---|---|---|---|
| SheetJS Community Edition | https://cdn.sheetjs.com/xlsx-0.20.3 / npm `xlsx` | Apache-2.0 | `node_modules/xlsx`, vendored `libs/xlsx.full.min.js` + `libs/xlsx.mjs` | Spreadsheet parse/write for P5 `.xlsx` (`js/core/sheetWorkbook.js`, `sheetEditor.js`) |
| mammoth | npm `mammoth` | BSD-2-Clause | `libs/mammoth.browser.js` | `.docx` → markdown (Locked #20 preview path) |
| pptx-vanilla-viewer | npm `pptx-vanilla-viewer` | Apache-2.0 | `libs/pptx-vanilla-viewer.mjs` + `.css` (esbuild bundle) | P5 F2 slide view; `googleFonts: false` for offline |
| docx-preview | npm `docx-preview` | MIT | `libs/docx-preview.mjs` (esbuild + jszip) | High-fidelity Word Quick Look; mammoth kept for Save as `.md` |
