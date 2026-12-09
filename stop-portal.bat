@echo off
:: Stops only the backend. IIS keeps running so the frontend stays accessible.
echo === Stopping backend...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":8051 .*LISTENING"') do (
    echo Killing PID %%p
    taskkill /PID %%p /F >nul 2>&1
)
echo Backend stopped. Frontend (IIS) is still running.
pause
