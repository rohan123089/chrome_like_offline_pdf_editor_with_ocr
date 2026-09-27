@echo off
setlocal EnableExtensions
title Offline PDF Editor
cd /d "%~dp0"

set "EXE=%~dp0dist\win-unpacked\Offline PDF Editor.exe"

where node >nul 2>&1
if errorlevel 1 (
  if exist "%EXE%" (
    start "" "%EXE%" %*
    exit /b 0
  )
  echo Node.js is required to build Offline PDF Editor: https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules\electron-builder" (
  echo Installing dependencies ^(first run only^)...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

rem Rebuilds dist\ only when source changed, and keeps the .pdf default pointed at it.
node scripts\ensure-build.cjs
if errorlevel 1 (
  if not exist "%EXE%" (
    pause
    exit /b 1
  )
  echo Opening the previous build instead.
  pause
)

start "" "%EXE%" %*
exit /b 0
