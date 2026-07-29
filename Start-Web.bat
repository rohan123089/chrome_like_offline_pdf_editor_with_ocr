@echo off
setlocal EnableDelayedExpansion

set "APP_DIR=%~dp0"
set "PORT=8080"
set "PAGE=http://localhost:%PORT%/chrome_like_offline_pdf_editor.html"

if not exist "%APP_DIR%chrome_like_offline_pdf_editor.html" (
  echo Could not find app HTML:
  echo %APP_DIR%chrome_like_offline_pdf_editor.html
  echo.
  pause
  exit /b 1
)

where py >nul 2>&1
if %errorlevel% equ 0 (
  echo Starting Python server ^(py^) in a separate window...
  start "Offline PDF Editor (web server)" cmd /k "cd /d ""%APP_DIR%"" ^&^& py -m http.server %PORT%"
  goto :openbrowser
)

where python >nul 2>&1
if %errorlevel% equ 0 (
  echo Starting Python server ^(python^) in a separate window...
  start "Offline PDF Editor (web server)" cmd /k "cd /d ""%APP_DIR%"" ^&^& python -m http.server %PORT%"
  goto :openbrowser
)

where node >nul 2>&1
if %errorlevel% equ 0 (
  echo Starting Node server ^(npx serve^) in a separate window...
  start "Offline PDF Editor (web server)" cmd /k "cd /d ""%APP_DIR%"" ^&^& npx --yes serve -l %PORT% ."
  goto :openbrowser
)

echo No Python ^(py/python^) or Node.js found.
echo Install Python from python.org or Node from nodejs.org, or use Start-App.bat ^(Electron^).
echo.
pause
exit /b 1

:openbrowser
echo Browser will open: %PAGE%
echo Close the server window when you are done.
echo.

timeout /t 2 /nobreak >nul
start "" "%PAGE%"

echo If the page does not load, wait a few seconds and open:
echo %PAGE%
echo.
pause
