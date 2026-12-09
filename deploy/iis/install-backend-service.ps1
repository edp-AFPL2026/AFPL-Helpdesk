#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Installs the Aakar Helpdesk FastAPI backend as a Windows service (via NSSM) and enables the IIS ARR proxy.

.EXAMPLE
  .\install-backend-service.ps1
  .\install-backend-service.ps1 -AppRoot D:\apps\aakar-helpdesk -NssmExe D:\tools\nssm\win64\nssm.exe

.NOTES
  Run it AFTER the virtualenv exists and backend\.env is filled in (see DEPLOY-IIS.md, steps 3-5).
  Safe to run again: it removes and re-creates the service.
#>
param(
    [string]$AppRoot     = "C:\apps\aakar-helpdesk",
    [string]$ServiceName = "AakarHelpdeskAPI",
    [string]$NssmExe     = "C:\tools\nssm\nssm.exe",
    [int]   $Port        = 8050
)

$ErrorActionPreference = "Stop"

$backend = Join-Path $AppRoot "backend"
$python  = Join-Path $backend ".venv\Scripts\python.exe"
$logs    = Join-Path $AppRoot "logs"

if (-not (Test-Path $python))                        { throw "Virtualenv not found: $python . Create it first (DEPLOY-IIS.md, step 3)." }
if (-not (Test-Path (Join-Path $backend ".env")))    { throw ".env not found in $backend (DEPLOY-IIS.md, step 4)." }
if (-not (Test-Path $NssmExe))                       { throw "NSSM not found at $NssmExe . Download it from https://nssm.cc and pass -NssmExe <path>." }

New-Item -ItemType Directory -Force -Path $logs | Out-Null

# ---- (re)install the service -------------------------------------------------------------
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
    Write-Host "Service '$ServiceName' already exists - removing it first..."
    & $NssmExe stop $ServiceName | Out-Null
    & $NssmExe remove $ServiceName confirm | Out-Null
}

# Bound to 127.0.0.1 on purpose: only IIS on this server can reach the API.
$uvicornArgs = "-m uvicorn app.main:app --host 127.0.0.1 --port $Port --proxy-headers"

& $NssmExe install $ServiceName $python $uvicornArgs
& $NssmExe set $ServiceName AppDirectory $backend
& $NssmExe set $ServiceName DisplayName "Aakar Helpdesk API"
& $NssmExe set $ServiceName Description "FastAPI backend for the Aakar Foundry IT Helpdesk"
& $NssmExe set $ServiceName Start SERVICE_AUTO_START
& $NssmExe set $ServiceName AppStdout (Join-Path $logs "api.out.log")
& $NssmExe set $ServiceName AppStderr (Join-Path $logs "api.err.log")
& $NssmExe set $ServiceName AppRotateFiles 1
& $NssmExe set $ServiceName AppRotateOnline 1
& $NssmExe set $ServiceName AppRotateBytes 10485760
& $NssmExe set $ServiceName AppExit Default Restart
& $NssmExe set $ServiceName AppRestartDelay 5000
& $NssmExe start $ServiceName

# ---- enable the ARR reverse proxy in IIS ---------------------------------------------------
$appcmd = Join-Path $env:windir "system32\inetsrv\appcmd.exe"
if (Test-Path $appcmd) {
    & $appcmd set config -section:system.webServer/proxy /enabled:"True" /timeout:"00:02:00" /commit:apphost | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Warning ("Could not enable the ARR proxy. Install 'Application Request Routing 3.0' (and 'URL Rewrite'), then run this script again. " +
                       "Or enable it manually: IIS Manager > server node > Application Request Routing Cache > Server Proxy Settings > Enable proxy.")
    } else {
        Write-Host "ARR proxy enabled."
    }
} else {
    Write-Warning "IIS (appcmd.exe) not found on this machine - skipped proxy setup."
}

# ---- health check --------------------------------------------------------------------------
Start-Sleep -Seconds 4
try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 10
    Write-Host "API is up: $($health.status) ($($health.app))" -ForegroundColor Green
} catch {
    Write-Warning "API did not answer yet. Check the logs in $logs (api.err.log)."
}
