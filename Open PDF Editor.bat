@echo off
setlocal
title Offline PDF Editor

set "APP=%~dp0"
set "EXE=%APP%dist\win-unpacked\Offline PDF Editor.exe"
set "ASAR=%APP%dist\win-unpacked\resources\app.asar"
set "SRC=%APP%js\app.js"

rem Warn when source is newer than the packed desktop build.
if exist "%EXE%" if exist "%SRC%" if exist "%ASAR%" (
  powershell -NoProfile -Command "if ((Get-Item -LiteralPath '%SRC%').LastWriteTime -gt (Get-Item -LiteralPath '%ASAR%').LastWriteTime) { Write-Host 'NOTE: Source is newer than the built app. Rebuild with: npm run dist' -ForegroundColor Yellow; Start-Sleep -Seconds 2 }"
)

if exist "%EXE%" (
  start "" "%EXE%" %*
  exit /b 0
)

rem Fallback: run Electron binary directly against current source (still no "npm start").
set "ELECTRON=%APP%node_modules\electron\dist\electron.exe"
if exist "%ELECTRON%" if exist "%APP%package.json" (
  start "" "%ELECTRON%" "%APP%." %*
  exit /b 0
)

echo Could not find Offline PDF Editor.
echo Expected either:
echo   %EXE%
echo or:
echo   %ELECTRON%
echo.
echo If you just updated the project, rebuild once with:
echo   npm run dist
echo.
pause
exit /b 1
