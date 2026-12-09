<#
  Installs RustDesk on a SUPPORT PC. Nothing else is needed: the installer registers the rustdesk:// link
  that the helpdesk's "Connect" uses, so there is no helper program.

  Run in PowerShell as Administrator:
      Set-ExecutionPolicy -Scope Process Bypass -Force
      .\setup-support-pc.ps1 -Installer "D:\Software\rustdesk-1.3.x-x86_64.exe"
#>
#requires -RunAsAdministrator
param([Parameter(Mandatory = $true)][string]$Installer)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $Installer)) { throw "Installer not found: $Installer" }
Start-Process -FilePath $Installer -ArgumentList '--silent-install' -Wait
Start-Sleep -Seconds 8
$exe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
if (-not (Test-Path $exe)) { throw "RustDesk did not install. Run the installer by hand once." }
$key = 'Registry::HKEY_CLASSES_ROOT\rustdesk'
if (Test-Path $key) { Write-Host "RustDesk is installed and the rustdesk:// link is registered." -ForegroundColor Green }
else { Write-Host "Installed, but the rustdesk:// link is not registered yet. Open RustDesk once, then check again." -ForegroundColor Yellow }
