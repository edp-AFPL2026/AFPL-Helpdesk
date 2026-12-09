<#
  Sets RustDesk up on a USER's PC so support can connect from the helpdesk with one click.

  Run in PowerShell **as Administrator**, once per PC:
      Set-ExecutionPolicy -Scope Process Bypass -Force
      .\setup-user-pc.ps1 -Installer "D:\Software\rustdesk-1.3.x-x86_64.exe"

  It installs RustDesk silently, sets the permanent password you type, and shows the PC's RustDesk ID.
  Then the person opens the helpdesk -> My Profile -> Remote assistance, and saves that ID and password.
  (Flags used: --silent-install, --password, --get-id. If a new RustDesk version changes them, see rustdesk.com/docs.)
#>
#requires -RunAsAdministrator
param(
    [Parameter(Mandatory = $true)][string]$Installer,
    [string]$Password
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Installer)) { throw "Installer not found: $Installer" }
if (-not $Password) {
    $secure = Read-Host "Choose a permanent RustDesk password (min 8 characters)" -AsSecureString
    $Password = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}
if ($Password.Length -lt 8) { throw "Use a password of at least 8 characters." }

$exe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
if (-not (Test-Path $exe)) {
    Write-Host "Installing RustDesk..."
    Start-Process -FilePath $Installer -ArgumentList '--silent-install' -Wait
    Start-Sleep -Seconds 10
}
if (-not (Test-Path $exe)) { throw "RustDesk did not install. Run the installer by hand once, then run this script again." }

# the background service must be running for the password and ID to be available
$svc = Get-Service -Name 'RustDesk' -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -ne 'Running') { Start-Service 'RustDesk'; Start-Sleep -Seconds 4 }

& $exe --password $Password | Out-Null
Start-Sleep -Seconds 2
$id = (& $exe --get-id | Out-String).Trim()

Write-Host ""
Write-Host "RustDesk is ready on this PC." -ForegroundColor Green
Write-Host "  RustDesk ID : $id"
Write-Host "  Password    : (the one you just chose)"
Write-Host ""
Write-Host "Next: helpdesk -> My Profile -> Remote assistance -> save this ID and password."
try { Set-Clipboard -Value $id; Write-Host "(The ID was copied to the clipboard.)" } catch { }
