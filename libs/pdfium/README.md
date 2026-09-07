# Pdfium WASM (offline)

Bundled from `@embedpdf/pdfium` for Electron / static packaging. **Do not load from a CDN at runtime.**

| File | Source |
|------|--------|
| `pdfium.wasm` | `node_modules/@embedpdf/pdfium/dist/pdfium.wasm` |
| `pdfium.js` | `node_modules/@embedpdf/pdfium/dist/index.browser.js` |

Refresh after upgrading the npm package:

```bash
npm install @embedpdf/pdfium@latest
mkdir -p libs/pdfium
cp node_modules/@embedpdf/pdfium/dist/pdfium.wasm libs/pdfium/
cp node_modules/@embedpdf/pdfium/dist/index.browser.js libs/pdfium/pdfium.js
```

`electron-builder` already packs `libs/**/*`.
