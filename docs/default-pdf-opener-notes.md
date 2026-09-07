# Default PDF Opener (Windows)

## Verified path (recommended)

1. Build the packaged app (once, or after source changes):
   ```bat
   npm run dist:dir
   ```
   This writes `dist\win-unpacked\Offline PDF Editor.exe`.
2. Launch with **`Open PDF Editor.bat`** (not `npm start`).
   - The bat prefers an installed / `dist-fresh` / `dist` Offline PDF Editor.exe and **never** starts bare `electron.exe`.
   - If no exe exists yet, it builds into `dist-fresh\win-unpacked\` then launches.
3. In the app: **More → Set as Default PDF**.
4. Windows Settings opens on **.pdf**. Choose **Offline PDF Editor**.

Windows will not keep a reliable default if you only used the Electron fallback (`npm start` / bare `electron.exe`). The UI warns when registration would target `electron.exe` or when you registered while still on that fallback. Re-run **Open PDF Editor.bat**, then **Set as Default PDF** again.

That registers this app under your user account as a PDF handler and opens the default-apps UI. Windows still requires you to confirm the default (by design).

## Installer path

1. `npm run dist` (or `npm run dist:dir` for unpacked only)
2. Install `dist\Offline PDF Editor Setup 1.0.0.exe` (full installer)
3. Either use **Set as Default PDF** in the app, or:
   - Settings → Apps → Default apps → PDF → Offline PDF Editor
4. Optional shortcut: **`Register Default PDF.bat`** (same registry helper; still needs Offline PDF Editor.exe).

## Hardening notes

- `electron/registerPdfAssociation.cjs` **refuses** to register `electron.exe` and only resolves Offline PDF Editor.exe candidates (`dist`, `dist-fresh`, or installed under `%LOCALAPPDATA%\Programs\...`).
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
- This session does not need to change your live Windows default to verify the code path — registry registration + Settings UI is enough.
