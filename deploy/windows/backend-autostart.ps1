<#
Runs the helpdesk backend in the background, automatically, with nothing to install (uses Windows Task Scheduler).

  * starts when the computer starts, before anyone signs in
  * starts again by itself if it stops
  * no window to keep open; output goes to backend\service.log

Open PowerShell AS ADMINISTRATOR in this folder (deploy\windows) and run one of:

  .\backend-autostart.ps1 -Install     # set it up and start it now
  .\backend-autostart.ps1 -Status      # is it running? last lines of the log
  .\backend-autostart.ps1 -Restart     # after copying a new version of the backend
  .\backend-autostart.ps1 -Stop        # stop it (it starts again at the next reboot)
  .\backend-autostart.ps1 -Remove      # take it away completely

If PowerShell refuses to run the script, first run:  Set-ExecutionPolicy -Scope Process Bypass
#>
param([switch]$Install, [switch]$Status, [switch]$Restart, [switch]$Stop, [switch]$Remove)

$ErrorActionPreference = 'Stop'
$TaskName = 'Aakar Helpdesk Backend'
$Runner   = Join-Path $PSScriptRoot 'run-backend.cmd'
$Backend  = (Resolve-Path (Join-Path $PSScriptRoot '..\..\backend')).Path
$Log      = Join-Path $Backend 'service.log'
$Port     = 8050

function Assert-Admin {
    $me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Please open PowerShell with "Run as administrator" and try again.'
    }
}

# The task runs cmd.exe, which runs python. Stopping the task only ends cmd.exe, so the backend's own python
# processes (launched from THIS backend folder) are ended too; nothing else on the computer is touched.
function Stop-Backend {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" |
        Where-Object { $_.CommandLine -like '*run-backend.cmd*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
        Where-Object { $_.CommandLine -like '*uvicorn*app.main:app*' -and $_.CommandLine -like "*--port $Port*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 2
}

function Show-Status {
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $t) { Write-Host "Not installed. Run: .\backend-autostart.ps1 -Install" -ForegroundColor Yellow; return }
    $listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    Write-Host "Task:     $($t.State)"
    if ($listening) { Write-Host "Backend:  RUNNING on port $Port (process $($listening[0].OwningProcess))" -ForegroundColor Green }
    else { Write-Host "Backend:  not answering on port $Port yet (it can take ~20 s after a start)" -ForegroundColor Yellow }
    Write-Host "Log file: $Log"
    if (Test-Path $Log) { Write-Host '--- last lines ---'; Get-Content $Log -Tail 12 }
}

if ($Status) { Show-Status; return }
Assert-Admin

if ($Remove) {
    Stop-Backend
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'Removed. The backend no longer starts by itself.' -ForegroundColor Green
    return
}
if ($Stop)    { Stop-Backend; Write-Host 'Stopped. It starts again at the next reboot, or with -Restart.' -ForegroundColor Green; return }
if ($Restart) { Stop-Backend; Start-ScheduledTask -TaskName $TaskName; Start-Sleep -Seconds 8; Show-Status; return }

if ($Install) {
    if (-not (Test-Path (Join-Path $Backend '.venv\Scripts\python.exe'))) { throw "No .venv in $Backend . Create it first (python -m venv .venv, then .venv\Scripts\pip install -r requirements.txt)." }
    if (-not (Test-Path (Join-Path $Backend '.env'))) { throw "No .env in $Backend . The backend needs it (copy .env.example and fill it in)." }

    # one backend only: close a start_api.bat / start-dev.bat window that is still running it
    $busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($busy) {
        Write-Host "Port $Port is in use (process $($busy[0].OwningProcess)) - probably the backend started from a .bat window." -ForegroundColor Yellow
        Write-Host 'It is stopped now so the background task can take over.'
        Stop-Backend
        Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
            Where-Object { $_.CommandLine -like '*uvicorn*app.main:app*' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 3
    }

    $action    = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Runner`"" -WorkingDirectory $Backend
    $trigger   = New-ScheduledTaskTrigger -AtStartup
    $trigger.Delay = 'PT30S'   # let the network come up first (Firestore, Google Drive, mail)
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
                 -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
        -Description 'Aakar Foundry IT Helpdesk backend (FastAPI on port 8050). Managed by deploy\windows\backend-autostart.ps1' -Force | Out-Null

    Start-ScheduledTask -TaskName $TaskName
    Write-Host "Installed. The backend now runs in the background and starts with Windows." -ForegroundColor Green
    Write-Host 'Waiting for it to answer...'
    Start-Sleep -Seconds 12
    Show-Status
    return
}

Get-Help $MyInvocation.MyCommand.Path -Detailed
