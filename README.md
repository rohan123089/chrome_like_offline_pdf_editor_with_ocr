# Offline PDF Editor

Local / offline PDF editor with annotations, Google Drive sync, OCR, and a tablet-ready PWA shell.

**Repo:** https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr

## Quick start (from GitHub)

```bat
git clone https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr.git
cd chrome_like_offline_pdf_editor_with_ocr
```

### Easiest on Windows

Double-click **`Install and Run.bat`**.

That will:

1. `npm install` (first run)
2. Launch the Electron desktop app

Or, if you already built / have the packaged app:

- **`Open PDF Editor.bat`** — runs `dist\win-unpacked\Offline PDF Editor.exe` when present

### Browser (no Electron)

Double-click **`Start-Web.bat`** (needs Python or Node), then open:

`http://localhost:8080/chrome_like_offline_pdf_editor.html`

Or from a terminal:

```bat
npm install
npm run web
```

### Phone / tablet (PWA)

1. Host this repo over **HTTPS** (GitHub Pages, Netlify, Cloudflare Pages, etc.)
2. Open the URL on the device → **Install app** / **Add to Home Screen**
3. Connect Google Drive in Account (same Client ID as desktop)

Pinch-zoom and editing work on-device. Prefer the desktop app for OCR All, medium/high compress, and large Compare.

See [docs/cloud-sync-setup.md](docs/cloud-sync-setup.md) for OAuth origins / redirect URIs.

## Commands

| Command | What it does |
|--------|----------------|
| `Install and Run.bat` | First-time: install deps + start Electron |
| `Open PDF Editor.bat` | Launch packaged exe (or Electron fallback) |
| `Start-Web.bat` | Static HTTP server + open browser |
| `npm start` | Electron against current source |
| `npm run web` | Serve static app on port 8080 |
| `npm run dist` | Build Windows installer / unpacked exe |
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

## Packaging note

`dist/` is not committed. After a fresh clone:

```bat
npm install
npm run dist
```

Then `Open PDF Editor.bat` uses the built exe.
