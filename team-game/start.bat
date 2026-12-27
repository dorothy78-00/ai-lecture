@echo off
setlocal
title Team Game Server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed.
  echo  The download page will open. Install the LTS version,
  echo  then double-click start.bat again.
  echo.
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

if not exist "node_modules\socket.io\package.json" goto install
if not exist "node_modules\express\package.json" goto install
if not exist "node_modules\qrcode\package.json" goto install
goto run

:install
echo  Installing... This happens only the first time.
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo  Install failed. Check the internet connection and try again.
  pause
  exit /b 1
)

:run
echo.
echo  Starting the game server. Keep this window open while playing.
echo  Close this window to stop the server.
echo.
node server.js --open
pause
