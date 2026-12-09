<#
  Run ONCE on each support PC (no administrator needed):
      powershell -ExecutionPolicy Bypass -File .\install-remote-helper.ps1
  It copies remote-helper.ps1 to %LOCALAPPDATA%\AakarHelpdesk and teaches Windows the link type helpdesk-remote://
  To remove: powershell -ExecutionPolicy Bypass -File .\install-remote-helper.ps1 -Remove
#>
param([switch]$Remove)
$dest = Join-Path $env:LOCALAPPDATA "AakarHelpdesk"
$key  = "HKCU:\Software\Classes\helpdesk-remote"

if ($Remove) {
    Remove-Item -Recurse -Force $key -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $dest -ErrorAction SilentlyContinue
    Write-Host "Removed."
    exit 0
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item (Join-Path $PSScriptRoot "remote-helper.ps1") (Join-Path $dest "remote-helper.ps1") -Force

New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name "(default)" -Value "URL:Aakar Helpdesk remote helper"
Set-ItemProperty -Path $key -Name "URL Protocol" -Value ""
New-Item -Path "$key\shell\open\command" -Force | Out-Null
$cmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"Add-Type -AssemblyName System.Web; & '$dest\remote-helper.ps1' '%1'`""
Set-ItemProperty -Path "$key\shell\open\command" -Name "(default)" -Value $cmd
Write-Host "Installed. In the portal, the 'Connect now' button will now open UltraViewer and connect."
Write-Host "Your browser asks once whether it may open the link: tick 'Always allow' for the helpdesk site."
