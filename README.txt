Offline PDF Editor
==================

START HERE
----------
Double-click:

  Open PDF Editor.bat

That is the only launcher you need. Each time it runs it:
  1. Installs dependencies on a fresh clone (needs Node.js from https://nodejs.org/)
  2. Rebuilds dist\win-unpacked\Offline PDF Editor.exe if any source changed
  3. Points the Windows .pdf registration at that exe
  4. Opens the app

So after any code change, one run of Open PDF Editor.bat (or "npm run build:app")
also updates what opens when you double-click a PDF.

FROM GITHUB
-----------
git clone https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr.git
cd chrome_like_offline_pdf_editor_with_ocr
Then double-click Open PDF Editor.bat.

MAKE IT YOUR DEFAULT PDF APP
----------------------------
Run Open PDF Editor.bat once, then in Windows Settings > Default apps choose
Offline PDF Editor for .pdf (or use More > Set as Default PDF inside the app).
Windows requires you to confirm this yourself. See docs\default-pdf-opener-notes.md.

GOOGLE DRIVE / PHONE SYNC
-------------------------
No app hosting required. Files sync through your Google Drive.

1. Open Account in the desktop app or Start-Web.bat
2. Paste a Google OAuth Client ID, then Connect Google Drive
3. Save PDFs to Drive folder "Offline PDF Editor"
4. On phone/tablet, open the same Drive folder (or run the app with the same account)

Desktop Drive uses loopback OAuth. See:
  docs\cloud-sync-setup.md

OPTIONAL (browser mode)
-----------------------
Double-click Start-Web.bat if you want the editor in Chrome/Edge.
Requires Python or Node on your PC. Or: npm run web
