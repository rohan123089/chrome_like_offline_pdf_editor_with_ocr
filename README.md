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

### Phone / tablet

You do **not** need to host this app. Sync goes through **your Google Drive**.

1. Use the desktop app (or `Start-Web.bat` on a PC) and Connect Drive
2. On phone/tablet, open the same Drive folder (`Offline PDF Editor`) or use any device where you run the app with the same Google account

Optional: if you want the in-browser PWA on a phone, serve the repo yourself over HTTPS (any static host or your own machine). That is optional — Drive sync works without it.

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
