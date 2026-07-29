Offline PDF Editor
==================

START HERE
----------
Double-click:

  Open PDF Editor.bat

That opens the desktop app. You do not need npm for day-to-day use.

Optional: double-click Install Desktop App.bat to put it in the Start Menu
(and then use Set as Default PDF inside the app).

MAKE IT YOUR DEFAULT PDF APP
----------------------------
1. Open the app with Open PDF Editor.bat
2. Click "Set as Default PDF" in the toolbar
3. In Windows Settings, choose Offline PDF Editor for .pdf files

GOOGLE DRIVE / PHONE SYNC
-------------------------
1. Open Account in the desktop app or Start-Web.bat
2. Paste a Google OAuth Client ID → Connect Google Drive
3. Save PDFs to Drive; open the same account on phone/tablet (web URL)

Desktop Drive uses loopback OAuth. See:
  docs\cloud-sync-setup.md

OPTIONAL (browser mode)
-----------------------
Double-click Start-Web.bat if you want the editor in Chrome/Edge.
Requires Python or Node on your PC.

AFTER YOU CHANGE SOURCE CODE
----------------------------
Rebuild so Open PDF Editor.bat matches your edits:

  npm run dist

If source is newer than the packed app, Open PDF Editor.bat will warn you.

FOLDER NOTES
------------
dist\win-unpacked\Offline PDF Editor.exe  = the built desktop program

Developers: npm start / npm run dist from this folder.
