Offline PDF Editor
==================

FROM GITHUB
-----------
git clone https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr.git
cd chrome_like_offline_pdf_editor_with_ocr

Then double-click:

  Install and Run.bat

(Needs Node.js from https://nodejs.org/ — runs npm install once, then starts the app.)

START HERE (already installed / built)
--------------------------------------
Double-click:

  Open PDF Editor.bat

That opens the desktop app when dist\ is built. You do not need npm for day-to-day use after that.

Optional: double-click Install Desktop App.bat to put it in the Start Menu
(and then use Set as Default PDF inside the app).

MAKE IT YOUR DEFAULT PDF APP
----------------------------
1. Build once: npm run dist:dir
2. Open the app with Open PDF Editor.bat (not npm start)
3. Click "Set as Default PDF" in More
4. In Windows Settings, choose Offline PDF Editor for .pdf files

See docs\default-pdf-opener-notes.md for details.

GOOGLE DRIVE / PHONE SYNC
-------------------------
No app hosting required. Files sync through your Google Drive.

1. Open Account in the desktop app or Start-Web.bat
2. Paste a Google OAuth Client ID → Connect Google Drive
3. Save PDFs to Drive folder "Offline PDF Editor"
4. On phone/tablet, open the same Drive folder (or run the app with the same account)

Desktop Drive uses loopback OAuth. See:
  docs\cloud-sync-setup.md

OPTIONAL (browser mode)
-----------------------
Double-click Start-Web.bat if you want the editor in Chrome/Edge.
Requires Python or Node on your PC.

Or: npm run web

AFTER YOU CHANGE SOURCE CODE
----------------------------
Rebuild so Open PDF Editor.bat matches your edits:

  npm run dist

If source is newer than the packed app, Open PDF Editor.bat will warn you.

FOLDER NOTES
------------
dist\win-unpacked\Offline PDF Editor.exe  = the built desktop program

Developers: npm start / npm run dist from this folder.
