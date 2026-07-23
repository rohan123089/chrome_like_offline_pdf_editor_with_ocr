# Default PDF Opener (Windows)

## Quick path (recommended)

1. Run the desktop app:
   - Dev: `npm start`
   - Or: `dist\win-unpacked\Offline PDF Editor.exe`
2. Click **Set as Default PDF** in the toolbar.
3. Windows Settings opens. Choose **Offline PDF Editor** for `.pdf`.

That registers this app under your user account as a PDF handler and opens the default-apps UI. Windows still requires you to confirm the default (by design).

## Installer path

1. `npm run dist`
2. Install `dist\Offline PDF Editor Setup 1.0.0.exe`
3. Either use **Set as Default PDF** in the app, or:
   - Settings → Apps → Default apps → PDF → Offline PDF Editor

## Double-click / Open with

The Electron shell:

- Uses a single-instance lock (second PDF opens in the existing window)
- Waits for the renderer to be ready before delivering the file path (no dropped first open)
- Reads the PDF through a secure preload bridge

## Notes

- Browser-only (`http://localhost`) cannot become the OS default PDF viewer; use the Electron app.
- OCR still needs local Tesseract files under `libs/` (or Chromium `TextDetector`). Without them, OCR buttons stay disabled.
