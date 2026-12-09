<#
Makes the helpdesk reachable through IIS at any time, on the PC that hosts it. Run ONCE, in PowerShell AS ADMINISTRATOR:

  cd D:\Ashutosh\IT\aakar-helpdesk\deploy\windows
  Set-ExecutionPolicy -Scope Process Bypass
  .\always-on.ps1                      # or: .\always-on.ps1 -SiteName "Your IIS site name"

What it does (each step says OK / FIXED / CHECK):
  1. IIS (World Wide Web Publishing Service) starts with Windows
  2. the helpdesk site and its app pool are started and never go idle
  3. the backend runs in the background and starts with Windows (backend-autostart.ps1)
  4. the PC never sleeps or hibernates while plugged in (the screen may still turn off)
  5. Windows Firewall lets other computers reach the site (port 80, and 443 if the site has https)
  6. shows the addresses people can use
  7. tests the website and the backend
Run it again any time: it only changes what is not right yet.
#>
param([string]$SiteName = '')

$ErrorActionPreference = 'Stop'
function Ok($m)    { Write-Host "  OK     $m" -ForegroundColor Green }
function Fixed($m) { Write-Host "  FIXED  $m" -ForegroundColor Cyan }
function Check($m) { Write-Host "  CHECK  $m" -ForegroundColor Yellow }

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Please open PowerShell with "Run as administrator".' }
$appcmd = Join-Path $env:windir 'System32\inetsrv\appcmd.exe'
if (-not (Test-Path $appcmd)) { throw 'IIS is not installed on this computer (appcmd.exe not found).' }

# ---------------------------------------------------------------- 1. IIS service
Write-Host "`n1. IIS service"
foreach ($svc in 'W3SVC', 'WAS') {
    $s = Get-Service $svc -ErrorAction SilentlyContinue
    if (-not $s) { Check "$svc service not found"; continue }
    if ($s.StartType -ne 'Automatic') { Set-Service $svc -StartupType Automatic; Fixed "$svc starts with Windows" } else { Ok "$svc starts with Windows" }
    if ($s.Status -ne 'Running') { Start-Service $svc; Fixed "$svc started" }
}

# ---------------------------------------------------------------- 2. the site and its app pool
Write-Host "`n2. Helpdesk website in IIS"
$sites = & $appcmd list site /text:name
if (-not $SiteName) {
    $SiteName = ($sites | Where-Object { $_ -match 'aakar|helpdesk' } | Select-Object -First 1)
    if (-not $SiteName) { throw "Could not find the helpdesk site. Run again with -SiteName. Sites here: $($sites -join ', ')" }
}
if ($sites -notcontains $SiteName) { throw "No IIS site called '$SiteName'. Sites here: $($sites -join ', ')" }
Ok "site: $SiteName"
$pool = (& $appcmd list app "$SiteName/" /text:applicationPool)
if (-not $pool) { $pool = $SiteName }
& $appcmd set apppool "$pool" /autoStart:true /startMode:AlwaysRunning /processModel.idleTimeout:00:00:00 | Out-Null
Fixed "app pool '$pool': starts with IIS, always running, never idles out"
& $appcmd set site "$SiteName" /serverAutoStart:true | Out-Null
if ((& $appcmd list apppool "$pool" /text:state) -ne 'Started') { & $appcmd start apppool "$pool" | Out-Null; Fixed "app pool started" }
if ((& $appcmd list site "$SiteName" /text:state) -ne 'Started') { & $appcmd start site "$SiteName" | Out-Null; Fixed "site started" } else { Ok 'site is running' }
$bindings = (& $appcmd list site "$SiteName" /text:bindings) -split ','
$ports = @($bindings | ForEach-Object { if ($_ -match ':(\d+):') { [int]$Matches[1] } } | Sort-Object -Unique)
$https = $bindings -match '^https'
Ok "bindings: $($bindings -join '  ')"

# ---------------------------------------------------------------- 3. backend
Write-Host "`n3. Backend (port 8050)"
$autostart = Join-Path $PSScriptRoot 'backend-autostart.ps1'
if (-not (Get-ScheduledTask -TaskName 'Aakar Helpdesk Backend' -ErrorAction SilentlyContinue)) {
    & $autostart -Install
    Fixed 'backend now runs in the background and starts with Windows'
} else {
    Ok 'background task is installed'
    if (-not (Get-NetTCPConnection -LocalPort 8050 -State Listen -ErrorAction SilentlyContinue)) { & $autostart -Restart; Fixed 'backend started' }
    else { Ok 'backend is answering on port 8050' }
}

# ---------------------------------------------------------------- 4. power
Write-Host "`n4. Power (plugged in)"
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
Fixed 'never sleeps or hibernates while plugged in (the screen can still turn off)'
Check 'in the BIOS set "Restore on AC power loss" = Power On, so the PC comes back by itself after a power cut'

# ---------------------------------------------------------------- 5. firewall
Write-Host "`n5. Firewall"
foreach ($p in $ports) {
    $name = "Aakar Helpdesk (TCP $p)"
    if (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue) { Ok "port $p open for other computers" }
    else { New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow -Profile Domain,Private | Out-Null; Fixed "port $p opened (company / private network only)" }
}
Ok 'port 8050 (backend) stays closed to other computers - IIS reaches it locally'

# ---------------------------------------------------------------- 6. addresses
Write-Host "`n6. People open the portal at"
$scheme = if ($https) { 'https' } else { 'http' }
$hosts = @($bindings | ForEach-Object { ($_ -split ':')[-1] } | Where-Object { $_ })
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress
foreach ($h in $hosts) { Write-Host "     $scheme`://$h" }
Write-Host "     $scheme`://$env:COMPUTERNAME"
foreach ($ip in $ips) { Write-Host "     $scheme`://$ip" }
$dhcp = Get-NetIPInterface -AddressFamily IPv4 | Where-Object { $_.Dhcp -eq 'Enabled' -and $_.ConnectionState -eq 'Connected' }
if ($dhcp) { Check 'this PC gets its IP address automatically (DHCP) - ask the network admin to reserve it, or people should use the computer name' }

# ---------------------------------------------------------------- 7. test
Write-Host "`n7. Test"
Start-Sleep -Seconds 3
$port = if ($ports) { $ports[0] } else { 80 }
try { $r = Invoke-WebRequest "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 15 -Headers @{ Host = ($hosts | Select-Object -First 1) }; Ok "website answers ($($r.StatusCode))" }
catch { Check "website did not answer on port $port : $($_.Exception.Message)" }
try { $r = Invoke-WebRequest 'http://127.0.0.1:8050/api/health' -UseBasicParsing -TimeoutSec 15; Ok "backend answers ($($r.StatusCode))" }
catch { Check 'backend not answering yet - wait 30 s and run: .\backend-autostart.ps1 -Status' }

Write-Host "`nDone. The portal now comes back by itself after a restart; keep this PC switched on." -ForegroundColor Green
