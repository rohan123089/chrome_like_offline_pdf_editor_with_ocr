@echo off
setlocal
title Install Offline PDF Editor

set "SETUP=%~dp0dist\Offline PDF Editor Setup 1.0.0.exe"
if not exist "%SETUP%" (
  echo Installer not found:
  echo %SETUP%
  echo.
  echo You can still use Open PDF Editor.bat without installing.
  echo Or rebuild with: npm run dist
  pause
  exit /b 1
)

echo This installs Offline PDF Editor to your PC ^(Start Menu + optional default PDF^).
echo.
start "" "%SETUP%"
