@echo off
setlocal EnableExtensions
title Offline PDF Editor

set "APP=%~dp0"
set "EXE_FRESH=%APP%dist-fresh\win-unpacked\Offline PDF Editor.exe"
set "EXE=%APP%dist\win-unpacked\Offline PDF Editor.exe"
set "SETUP=%APP%dist\Offline PDF Editor Setup 1.0.0.exe"
set "INSTALLED=%LOCALAPPDATA%\Programs\Offline PDF Editor\Offline PDF Editor.exe"

rem Prefer real Offline PDF Editor.exe only — never electron.exe (taskbar shows "Electron").
if exist "%INSTALLED%" (
  start "" "%INSTALLED%" %*
  exit /b 0
)
if exist "%EXE_FRESH%" (
  start "" "%EXE_FRESH%" %*
  exit /b 0
)
if exist "%EXE%" (
  start "" "%EXE%" %*
  exit /b 0
)

if exist "%SETUP%" (
  echo.
  echo Offline PDF Editor is not installed yet.
  echo Opening the installer. Finish it, then run this again.
  echo After that use "Register Default PDF.bat" so it appears in Default apps.
  echo.
  start "" "%SETUP%"
  pause
  exit /b 0
)

echo No Offline PDF Editor.exe found. Building one...
where npm >nul 2>&1
if errorlevel 1 (
  echo npm not found. Install Node.js first.
  pause
  exit /b 1
)
pushd "%APP%"
call npx electron-builder --win --dir --config.directories.output=dist-fresh
set "BUILD_ERR=%ERRORLEVEL%"
popd
if not "%BUILD_ERR%"=="0" (
  echo Build failed. Close other Electron windows and retry.
  pause
  exit /b %BUILD_ERR%
)
if exist "%EXE_FRESH%" (
  start "" "%EXE_FRESH%" %*
  exit /b 0
)
echo Build finished but exe missing.
pause
exit /b 1
