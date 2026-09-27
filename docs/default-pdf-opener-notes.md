# Default PDF Opener (Windows)

## Verified path (recommended)

1. Double-click **`Open PDF Editor.bat`**. It runs `scripts/ensure-build.cjs`, which:
   - rebuilds `dist\win-unpacked\Offline PDF Editor.exe` when any packaged input (`package.json` → `build.files`) is newer than `app.asar`
   - waits for you to close a running copy first (Windows locks the exe while it runs)
   - re-points the `.pdf` registration (`OfflinePDFEditor.PDF` ProgID, App Paths, Capabilities) at that exe if it points anywhere else
2. Windows Settings → Default apps → `.pdf` → **Offline PDF Editor** (one time; Windows requires the user to confirm). **More → Set as Default PDF** in the app opens the same page.

`dist\win-unpacked\` is the only build folder. Registration always targets it, so the default never drifts to an older copy. Double-clicking a PDF launches the exe directly and does not rebuild — run the launcher (or `npm run build:app`) after code changes.

Windows will not keep a reliable default if you only used the Electron fallback (`npm start` / bare `electron.exe`). The UI warns when registration would target `electron.exe` or when you registered while still on that fallback.

## Installer path

1. `npm run dist`
2. Install `dist\Offline PDF Editor Setup 1.0.0.exe`
3. Settings → Apps → Default apps → PDF → Offline PDF Editor

An installed copy is a snapshot; it does not update when source changes. Prefer the launcher for day-to-day use.

## Hardening notes

- `electron/registerPdfAssociation.cjs` **refuses** to register `electron.exe` and only resolves Offline PDF Editor.exe candidates (`dist`, or installed under `%LOCALAPPDATA%\Programs\...`).
- From `npm start`, **Set as Default PDF** either fails with a build hint or (if a packaged exe already exists) registers that exe and warns you to reopen via Open PDF Editor.bat.

## Double-click / Open with

The Electron shell:

- Uses a single-instance lock (second PDF opens in the existing window)
- Waits for the renderer to be ready before delivering the file path (no dropped first open)
- Reads the PDF through a secure preload bridge
- Sets a Windows AppUserModelId so the packaged app groups under **Offline PDF Editor**

## Notes

- Browser-only (`http://localhost`) cannot become the OS default PDF viewer; use the desktop app.
- OCR still needs local Tesseract files under `libs/` (or Chromium `TextDetector`). Without them, OCR buttons stay disabled.
