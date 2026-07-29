# Offline PDF Editor (developer notes)

**Day-to-day use:** go up one folder and double-click `Open PDF Editor.bat`.

That runs `dist/win-unpacked/Offline PDF Editor.exe` — no npm required.

## Phone / tablet sync (no database)

Users store PDFs in **their own Google Drive**. See [docs/cloud-sync-setup.md](docs/cloud-sync-setup.md).

Quick path: desktop app or `Start-Web.bat` → Account → paste Google Client ID → Connect Google Drive.

## Study stickers

Annotate pocket → study sticker tool → drag a cover → click to reveal/hide. On Download, choose include covers / reveal all / omit stickers.

## Rebuild the desktop app (when you change code)

```bat
npm run dist
```

Then use `Open PDF Editor.bat` again.

## Dev launch (optional)

```bat
npm start
```

## OCR

Offline OCR files are already under `libs/` (Tesseract + English data). Add more `.traineddata` under `libs/tessdata` and extend the OCR lang select.