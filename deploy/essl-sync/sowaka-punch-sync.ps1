# Sowaka punch sync: sends new punches from an eSSL eTimeTrackLite database
# (SQL Server, monthly tables DeviceLogs_<month>_<year>) to Sowaka.
#
# Runs on the company's own computer from Task Scheduler (see install.ps1).
# It only reads the eSSL database. What it has sent is remembered per table in
# state.json (the last DeviceLogId), and only moves on after Sowaka has answered,
# so a failed run is simply repeated by the next one. Sending a punch twice is
# harmless: Sowaka keeps a day's first and last swipe.
#
# config.json, beside this file:
#   { "apiBase": "https://...", "deviceKey": "swk_dev_...", "sqlConnectionString": "Server=...;Database=...;..." }
param([string]$Dir = $PSScriptRoot)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$configPath = Join-Path $Dir 'config.json'
$statePath = Join-Path $Dir 'state.json'
$logPath = Join-Path $Dir 'sync.log'
$batch = 500

function Write-Log([string]$message) {
  Add-Content -Path $logPath -Value ("{0} {1}" -f (Get-Date -Format s), $message) -Encoding UTF8
}
function Save-State($state) {
  $tmp = "$statePath.tmp"
  ($state | ConvertTo-Json -Compress) | Set-Content -Path $tmp -Encoding UTF8
  Move-Item -Path $tmp -Destination $statePath -Force
}
function Read-Rows($conn, [string]$sql, [hashtable]$params) {
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = $sql
  $cmd.CommandTimeout = 60
  foreach ($name in $params.Keys) { [void]$cmd.Parameters.AddWithValue($name, $params[$name]) }
  $table = New-Object System.Data.DataTable
  [void](New-Object System.Data.SqlClient.SqlDataAdapter $cmd).Fill($table)
  return ,$table
}

# One run at a time: a slow run must not be overtaken by the next one.
$mutex = New-Object System.Threading.Mutex($false, 'Global\SowakaPunchSync')
if (-not $mutex.WaitOne(0)) { exit 0 }
$conn = $null
try {
  # Keep the log small: start again past 1 MB, keeping the old one once.
  if ((Test-Path $logPath) -and (Get-Item $logPath).Length -gt 1MB) { Move-Item $logPath "$logPath.old" -Force }

  $cfg = Get-Content $configPath -Raw | ConvertFrom-Json
  $state = @{}
  if (Test-Path $statePath) {
    (Get-Content $statePath -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $state[$_.Name] = [int64]$_.Value }
  }

  $conn = New-Object System.Data.SqlClient.SqlConnection $cfg.sqlConnectionString
  $conn.Open()
  # Every monthly table, oldest first: a machine that was offline uploads old
  # punches late, and they land in the table of the month they were made in.
  $tables = Read-Rows $conn "SELECT name FROM sys.tables WHERE name LIKE 'DeviceLogs[_]%[_]%' ORDER BY create_date" @{}
  $sent = 0; $matched = 0; $unknown = @{}
  foreach ($row in $tables.Rows) {
    $table = [string]$row.name
    if ($table -notmatch '^DeviceLogs_\d{1,2}_\d{4}$') { continue }
    $last = if ($state.ContainsKey($table)) { $state[$table] } else { [int64]0 }
    while ($true) {
      $rows = Read-Rows $conn "SELECT TOP $batch DeviceLogId, LTRIM(RTRIM(UserId)) AS UserId, CONVERT(varchar(19), LogDate, 126) AS At FROM [$table] WHERE DeviceLogId > @last ORDER BY DeviceLogId" @{ '@last' = $last }
      if ($rows.Rows.Count -eq 0) { break }
      $punches = @($rows.Rows | ForEach-Object { @{ id = [string]$_.UserId; at = [string]$_.At } })
      $body = @{ punches = $punches } | ConvertTo-Json -Depth 4 -Compress
      $answer = Invoke-RestMethod -Method Post -Uri ($cfg.apiBase.TrimEnd('/') + '/attendance/punch/device') `
        -Headers @{ Authorization = "Bearer $($cfg.deviceKey)" } -ContentType 'application/json; charset=utf-8' `
        -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 90
      if (-not $answer.success) { throw "Sowaka refused the punches: $($answer.message)" }
      $last = [int64]($rows.Rows[$rows.Rows.Count - 1].DeviceLogId)
      $state[$table] = $last
      Save-State $state
      $sent += $rows.Rows.Count; $matched += [int]$answer.matched
      foreach ($id in @($answer.unknownIds)) { if ($id) { $unknown[[string]$id] = $true } }
    }
  }
  # A line a day even when nothing was sent, so a stopped task shows as silence.
  $quietDay = -not (Test-Path $logPath) -or (Get-Item $logPath).LastWriteTime.Date -lt (Get-Date).Date
  if ($sent -gt 0) {
    $note = if ($unknown.Count) { "; IDs with no Sowaka account: " + (($unknown.Keys | Sort-Object) -join ', ') } else { '' }
    Write-Log "sent $sent punches, $matched matched$note"
  } elseif ($quietDay) { Write-Log 'nothing new' }
  exit 0
}
catch {
  Write-Log ("ERROR " + $_.Exception.Message)
  exit 1
}
finally {
  if ($conn) { $conn.Close() }
  $mutex.ReleaseMutex()
}
