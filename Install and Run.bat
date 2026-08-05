@echo off
setlocal
title Offline PDF Editor — Install and Run

set "APP=%~dp0"
cd /d "%APP%"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is required for a fresh install from GitHub.
  echo Download: https://nodejs.org/
  echo.
  echo Or use Start-Web.bat if you only have Python.
  echo.
  pause
  exit /b 1
)

if not exist "%APP%package.json" (
  echo Could not find package.json in:
  echo %APP%
  pause
  exit /b 1
)

if not exist "%APP%node_modules\electron" (
  echo Installing dependencies ^(npm install^)...
  echo This only runs the first time.
  echo.
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

echo Starting Offline PDF Editor...
call npm start
exit /b %errorlevel%
