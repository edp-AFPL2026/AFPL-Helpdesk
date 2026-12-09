@echo off
REM Runs the helpdesk backend and starts it again if it ever stops (crash, update, lost network...).
REM Started by the "Aakar Helpdesk Backend" task (see backend-autostart.ps1). Output goes to backend\service.log.
setlocal
cd /d "%~dp0..\..\backend"
if not exist ".venv\Scripts\python.exe" (
  echo [%date% %time%] .venv not found in %cd% - run: python -m venv .venv ^&^& .venv\Scripts\pip install -r requirements.txt>> service.log
  exit /b 1
)
:loop
echo.>> service.log
echo ===== [%date% %time%] starting backend =====>> service.log
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8051 >> service.log 2>&1
echo ===== [%date% %time%] backend stopped (exit code %errorlevel%), starting again in 15 seconds =====>> service.log
REM wait 15 s without needing a console (timeout.exe does not work in a background task)
ping -n 16 127.0.0.1 >nul
goto loop
