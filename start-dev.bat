@echo off
REM DEVELOPMENT ONLY (while changing code): live preview of the website on http://localhost:5173,
REM plus the backend (port 8050) unless it already runs in the background.
REM For normal use open the portal with start-portal.bat (IIS) instead - closing THIS window stops the backend it started.
REM Press Ctrl+C once (or close the window) to stop.
cd /d "%~dp0frontend"
if not exist node_modules call npm install
netstat -ano | findstr /r /c:":8050 .*LISTENING" >nul
if %errorlevel%==0 (
  echo The backend is already running in the background on port 8050 - starting the website preview only.
  call npm run dev
) else (
  call npm run dev:all
)
