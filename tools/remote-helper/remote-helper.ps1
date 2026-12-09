<#
  Aakar Helpdesk remote helper (runs on each SUPPORT PC).
  The portal's "Connect now" button opens a link  helpdesk-remote://connect?id=123456789&pw=abc123
  Windows hands that link to this script, which starts UltraViewer and connects to that partner.

  UltraViewer takes the partner on the command line:  UltraViewer_Desktop.exe -i:ID -p:PASSWORD
  (UltraViewer must already be running when those switches are used, so it is started first.)
#>
param([Parameter(Position = 0)][string]$Link)

Add-Type -AssemblyName System.Windows.Forms
function Fail($m) { [System.Windows.Forms.MessageBox]::Show($m, "Aakar Helpdesk remote helper") | Out-Null; exit 1 }

if (-not $Link -or $Link -notmatch '^helpdesk-remote://connect\?(.+)$') { Fail "This link is not a valid remote-connect link." }
$query = [System.Web.HttpUtility]::ParseQueryString($Matches[1])
$id = ("" + $query["id"]) -replace '\s', ''
$pw = "" + $query["pw"]

# only plain characters are passed on, so nothing in a link can run a command
if ($id -notmatch '^\d{6,12}$')                         { Fail "The UltraViewer ID in the link is not valid." }
if ($pw -notmatch '^[A-Za-z0-9!@#$%^&*_.+=-]{1,64}$')   { Fail "The password has a character this helper cannot pass on. Open UltraViewer and type it by hand (use the Copy buttons in the portal)." }

$candidates = @(
    "$env:ProgramFiles\UltraViewer\UltraViewer_Desktop.exe",
    "${env:ProgramFiles(x86)}\UltraViewer\UltraViewer_Desktop.exe",
    "$env:LOCALAPPDATA\UltraViewer\UltraViewer_Desktop.exe"
)
$uv = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $uv) { Fail "UltraViewer was not found. Install it on this PC first." }

if (-not (Get-Process -Name "UltraViewer_Desktop" -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath $uv
    Start-Sleep -Seconds 6          # let the UltraViewer window and its connection come up
}
Start-Process -FilePath $uv -ArgumentList @("-i:$id", "-p:$pw")
