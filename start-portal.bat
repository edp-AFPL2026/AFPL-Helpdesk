@echo off
set "ROOT=%~dp0"
set "PORTAL_URL=http://192.168.1.137:8050/"

netstat -ano | findstr /r /c:":8051 .*LISTENING" >nul
if %errorlevel%==0 (
    echo Backend already running. Opening portal...
    goto ready
)

echo === Starting backend...
set "BDIR=%ROOT%backend"
powershell -NoProfile -Command "Start-Process -FilePath '%BDIR%\.venv\Scripts\python.exe' -ArgumentList '-m','uvicorn','app.main:app','--host','127.0.0.1','--port','8051' -WorkingDirectory '%BDIR%' -WindowStyle Hidden"

echo Waiting for backend to start...
for /l %%i in (1,1,30) do (
    netstat -ano | findstr /r /c:":8051 .*LISTENING" >nul && goto ready
    timeout /t 1 /nobreak >nul
)
echo ERROR: Backend did not start. Check that .venv exists in the backend folder.
pause
exit /b 1

:ready
echo Syncing frontend build to IIS web root...
robocopy "%ROOT%frontend\dist" "C:\apps\aakar-helpdesk\frontend-dist" /MIR /NJH /NJS /NFL /NDL >nul
echo Backend is running. Opening %PORTAL_URL%
start "" "%PORTAL_URL%"
