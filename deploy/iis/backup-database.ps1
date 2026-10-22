<#
.SYNOPSIS
  Nightly PostgreSQL backup for the helpdesk database. Schedule it with Windows Task Scheduler.

.EXAMPLE
  .\backup-database.ps1
  .\backup-database.ps1 -PgBin "C:\Program Files\PostgreSQL\17\bin" -KeepDays 60

.NOTES
  The password is NOT stored here. Create %APPDATA%\postgresql\pgpass.conf for the account that runs the task:
      localhost:5432:aakar_helpdesk:helpdesk:YOUR_DB_PASSWORD
  Restore with:  pg_restore -h localhost -U helpdesk -d aakar_helpdesk --clean <file>.dump
  Ticket images are in Google Drive, so they are not part of this backup.
#>
param(
    [string]$BackupDir = "C:\apps\aakar-helpdesk\backups",
    [string]$Db        = "aakar_helpdesk",
    [string]$DbUser    = "helpdesk",
    [string]$PgBin     = "C:\Program Files\PostgreSQL\16\bin",
    [int]   $KeepDays  = 30
)

$ErrorActionPreference = "Stop"

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$file  = Join-Path $BackupDir ("{0}_{1}.dump" -f $Db, $stamp)

& (Join-Path $PgBin "pg_dump.exe") -h localhost -U $DbUser -F c -f $file $Db
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit code $LASTEXITCODE)" }

# keep only the last N days
Get-ChildItem $BackupDir -Filter "*.dump" |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } |
    Remove-Item -Force

Write-Host "Backup written: $file"
