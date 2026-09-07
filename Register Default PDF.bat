@echo off
setlocal EnableExtensions
title Register Offline PDF Editor as default PDF

set "APP=%~dp0"
set "EXE_FRESH=%APP%dist-fresh\win-unpacked\Offline PDF Editor.exe"
set "EXE=%APP%dist\win-unpacked\Offline PDF Editor.exe"
set "SETUP=%APP%dist\Offline PDF Editor Setup 1.0.0.exe"
set "INSTALLED=%LOCALAPPDATA%\Programs\Offline PDF Editor\Offline PDF Editor.exe"

echo.
echo Registers Offline PDF Editor so it appears under Windows Default apps for .pdf
echo Windows still requires you to click Set default once.
echo.

if exist "%INSTALLED%" set "TARGET=%INSTALLED%"
if not defined TARGET if exist "%EXE_FRESH%" set "TARGET=%EXE_FRESH%"
if not defined TARGET if exist "%EXE%" set "TARGET=%EXE%"

if not defined TARGET (
  echo Offline PDF Editor.exe is missing.
  if exist "%SETUP%" (
    echo Opening the installer. Finish install, then run this bat again.
    start "" "%SETUP%"
    pause
    exit /b 1
  )
  echo Building Offline PDF Editor.exe...
  pushd "%APP%"
  call npx electron-builder --win --dir --config.directories.output=dist-fresh
  set "BUILD_ERR=%ERRORLEVEL%"
  popd
  if not "%BUILD_ERR%"=="0" (
    echo Build failed.
    pause
    exit /b %BUILD_ERR%
  )
  if exist "%EXE_FRESH%" set "TARGET=%EXE_FRESH%"
)

if not defined TARGET (
  echo Still no Offline PDF Editor.exe.
  pause
  exit /b 1
)

echo Using:
echo   %TARGET%
echo.
pushd "%APP%"
node "electron\registerPdfAssociation.cjs" "%TARGET%"
set "REG_ERR=%ERRORLEVEL%"
popd

if not "%REG_ERR%"=="0" (
  echo Registration failed.
  pause
  exit /b %REG_ERR%
)

echo.
echo Done. In the Settings window that opened:
echo   1. Find Offline PDF Editor
echo   2. Choose it for .pdf / Set default
echo.
echo Tip: also open the app with "Open PDF Editor.bat" so the taskbar says Offline PDF Editor.
echo.
pause
exit /b 0
