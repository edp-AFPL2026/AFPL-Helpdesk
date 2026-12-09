#Requires -RunAsAdministrator
<#
.SYNOPSIS
  One file that installs and starts the whole Aakar Helpdesk on this Windows server. Afterwards nothing has to be
  started by hand: the backend is a Windows service that starts with the server, and IIS serves the website.

.EXAMPLE
  .\setup-all.ps1 -SiteHost helpdesk.yourcompany.local
  .\setup-all.ps1 -SiteHost helpdesk.yourcompany.local -AppRoot D:\apps\aakar-helpdesk -NssmExe D:\tools\nssm\win64\nssm.exe

.NOTES
  Before running, have ready:
    * IIS + URL Rewrite + Application Request Routing installed, Python 3.12 installed, NSSM unzipped
    * this whole project unzipped; run the script from its deploy\iis folder
    * backend\.env filled in (copy deploy\iis\backend.env.iis.example)
    * Node.js on this machine IF you want the script to build the website; otherwise put a ready "dist" folder
      next to this project (frontend\dist) built on another PC.
  Safe to run again (it is also how you UPDATE: copy the new files over, run it again; .env and .venv are kept).
  Not tested on a real Windows server: run it on a test machine first.
#>
param(
    [Parameter(Mandatory = $true)][string]$SiteHost,
    [string]$AppRoot     = "C:\apps\aakar-helpdesk",
    [string]$NssmExe     = "C:\tools\nssm\win64\nssm.exe",
    [string]$ServiceName = "AakarHelpdeskAPI",
    [string]$SiteName    = "AakarHelpdesk",
    [int]   $Port        = 8050,
    [int]   $SitePort    = 80
)
$ErrorActionPreference = "Stop"
# A development virtualenv that is still "activated" in this window would be picked up instead of the real Python.
if ($env:VIRTUAL_ENV) {
    $env:PATH = (($env:PATH -split ";") | Where-Object { $_ -and ($_ -notlike "$env:VIRTUAL_ENV*") }) -join ";"
    Remove-Item Env:VIRTUAL_ENV -ErrorAction SilentlyContinue
}
function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }

$project = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path        # the unzipped project
$backend = Join-Path $AppRoot "backend"
$webroot = Join-Path $AppRoot "frontend-dist"
$logs    = Join-Path $AppRoot "logs"
$python  = Join-Path $backend ".venv\Scripts\python.exe"

# ---------------------------------------------------------------- 1. files
Step "1/6 Copying the backend"
New-Item -ItemType Directory -Force -Path $backend, $webroot, $logs | Out-Null
if ($project -ne (Split-Path $AppRoot -Parent) -and ((Resolve-Path $project).Path -ne (Resolve-Path $AppRoot -ErrorAction SilentlyContinue).Path)) {
    # robocopy keeps the server's own .env, .venv, runtime_cache and secrets untouched
    robocopy (Join-Path $project "backend") $backend /E /XD ".venv" "runtime_cache" "__pycache__" "uploads" /XF ".env" "*.db" "firebase_key.json" | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copying the backend failed (robocopy code $LASTEXITCODE)." }
}
if (-not (Test-Path (Join-Path $backend ".env"))) {
    Copy-Item (Join-Path $PSScriptRoot "backend.env.iis.example") (Join-Path $backend ".env")
    throw "A new .env was created at $backend\.env . Open it, fix every line marked CHANGE, then run this script again."
}
if ((Get-Content (Join-Path $backend ".env") -Raw) -match "CHANGE") {
    throw "$backend\.env still contains the word CHANGE. Fix those lines first, then run this script again."
}

# ---------------------------------------------------------------- 2. python
Step "2/6 Python environment"
if (Test-Path $python) {
    # a broken environment left by an earlier failed run is thrown away and rebuilt
    & $python -c "import sys, encodings" 2>$null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "The existing Python environment is broken - rebuilding it."
        Remove-Item -Recurse -Force (Join-Path $backend ".venv")
    }
}
if (-not (Test-Path $python)) {
    # use whichever Python 3.10+ is installed: the py launcher (newest 3.x), else python on PATH
    $made = $false
    foreach ($try in @(@("py", "-3"), @("python"))) {
        if (-not (Get-Command $try[0] -ErrorAction SilentlyContinue)) { continue }
        $extra = @($try | Select-Object -Skip 1)
        $ver = & $try[0] @extra --version 2>&1
        if ($LASTEXITCODE -ne 0 -or "$ver" -notmatch "Python 3\.(\d+)" -or [int]$Matches[1] -lt 10) { continue }
        Write-Host "Using $ver"
        & $try[0] @extra -m venv (Join-Path $backend ".venv")
        if (Test-Path $python) { $made = $true; break }
    }
    if (-not $made) { throw "No Python 3.10 or newer found. Install Python 3.12 from python.org (tick 'Add python.exe to PATH' and 'Install for all users'), open a NEW PowerShell window, and run this script again." }
}
& $python -m pip install --upgrade pip --quiet
if ($LASTEXITCODE -ne 0) { throw "pip could not run. Delete $backend\.venv and run this script again." }
& $python -m pip install -r (Join-Path $backend "requirements.txt") --quiet
if ($LASTEXITCODE -ne 0) { throw "Installing the Python packages failed. Read the messages above (internet access to pypi.org is needed)." }
Push-Location $backend
try {
    if ((Get-Content ".env" -Raw) -match "(?m)^DATABASE_BACKEND=firestore") {
        & $python -m app.scripts.firestore_check
        if ($LASTEXITCODE -ne 0) { throw "Firestore check failed. Fix FIREBASE_PROJECT_ID / FIREBASE_CREDENTIALS in .env." }
    }
} finally { Pop-Location }

# ---------------------------------------------------------------- 3. website
Step "3/6 Website files"
$dist = Join-Path $project "frontend\dist"
if ((Get-Command npm -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $project "frontend\package.json"))) {
    Push-Location (Join-Path $project "frontend")
    try { npm install --no-audit --no-fund; npm run build } finally { Pop-Location }
}
if (-not (Test-Path (Join-Path $dist "index.html"))) {
    throw "No built website found at $dist . Install Node.js here, or run 'npm run build' on another PC and copy the 'dist' folder to $dist ."
}
robocopy $dist $webroot /MIR | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying the website failed (robocopy code $LASTEXITCODE)." }
if (-not (Test-Path (Join-Path $webroot "web.config"))) { throw "web.config is missing in $webroot ." }

# ---------------------------------------------------------------- 4. backend service
Step "4/6 Backend service (starts with Windows, restarts if it crashes)"
if (-not (Test-Path $NssmExe)) { throw "NSSM not found at $NssmExe . Download from https://nssm.cc and pass -NssmExe <path>." }
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
    & $NssmExe stop $ServiceName | Out-Null
    & $NssmExe remove $ServiceName confirm | Out-Null
}
& $NssmExe install $ServiceName $python "-m uvicorn app.main:app --host 127.0.0.1 --port $Port --proxy-headers" | Out-Null
& $NssmExe set $ServiceName AppDirectory $backend | Out-Null
& $NssmExe set $ServiceName DisplayName "Aakar Helpdesk API" | Out-Null
& $NssmExe set $ServiceName Start SERVICE_AUTO_START | Out-Null
& $NssmExe set $ServiceName AppStdout (Join-Path $logs "api.out.log") | Out-Null
& $NssmExe set $ServiceName AppStderr (Join-Path $logs "api.err.log") | Out-Null
& $NssmExe set $ServiceName AppRotateFiles 1 | Out-Null
& $NssmExe set $ServiceName AppRotateBytes 10485760 | Out-Null
& $NssmExe set $ServiceName AppExit Default Restart | Out-Null
& $NssmExe set $ServiceName AppRestartDelay 5000 | Out-Null
& $NssmExe start $ServiceName | Out-Null

# ---------------------------------------------------------------- 5. IIS
Step "5/6 IIS site"
$appcmd = Join-Path $env:windir "system32\inetsrv\appcmd.exe"
& $appcmd set config -section:system.webServer/proxy /enabled:"True" /timeout:"00:02:00" /commit:apphost | Out-Null
& $appcmd set config -section:system.webServer/proxy /preserveClientIp:"True" /reverseRewriteHostInResponseHeaders:"False" /commit:apphost 2>$null | Out-Null
Import-Module WebAdministration
if (-not (Test-Path "IIS:\AppPools\$SiteName")) {
    New-WebAppPool -Name $SiteName | Out-Null
    Set-ItemProperty "IIS:\AppPools\$SiteName" -Name managedRuntimeVersion -Value ""
}
if (-not (Get-Website -Name $SiteName -ErrorAction SilentlyContinue)) {
    New-Website -Name $SiteName -PhysicalPath $webroot -ApplicationPool $SiteName -Port $SitePort -HostHeader $SiteHost | Out-Null
}
icacls $webroot /grant "IIS AppPool\${SiteName}:(OI)(CI)RX" | Out-Null

# ---------------------------------------------------------------- 6. check
Step "6/6 Check"
Start-Sleep -Seconds 6
try {
    $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 15
    Write-Host "Backend is up: $($h.status) ($($h.app))" -ForegroundColor Green
} catch { Write-Warning "Backend did not answer. Read $logs\api.err.log" }

Write-Host @"

Done. Nothing needs to be started by hand any more:
  * the backend service '$ServiceName' starts with Windows (restart it with: Restart-Service $ServiceName)
  * IIS serves the website at http://$SiteHost
Still to do once:
  * add an https binding with your certificate (IIS Manager > $SiteName > Bindings)
  * create the first admin if you have not:  cd $backend ; .\.venv\Scripts\python -m app.scripts.set_admin
  * tick 'Preserve client IP in X-Forwarded-For' (IIS Manager > server > Application Request Routing Cache > Server Proxy Settings)
To update later: copy the new project files, run this script again.
"@
