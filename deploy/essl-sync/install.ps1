# Installs the Sowaka punch sync for the signed-in Windows user: the folder
# %LOCALAPPDATA%\SowakaPunchSync with the script and config.json, and a
# scheduled task that runs it every 15 minutes.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1 -ApiBase https://... -DeviceKey swk_dev_... -SqlConnectionString "Server=...;Database=...;User Id=...;Password=...;TrustServerCertificate=True"
#
# The task is made to run whether or not the user is signed in (no password is
# stored). Where Windows does not allow that without an administrator, it falls
# back to a task that runs while the user is signed in, started without a window.
param(
  [Parameter(Mandatory = $true)][string]$ApiBase,
  [Parameter(Mandatory = $true)][string]$DeviceKey,
  [Parameter(Mandatory = $true)][string]$SqlConnectionString,
  [int]$EveryMinutes = 15
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'SowakaPunchSync'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item -Path (Join-Path $PSScriptRoot 'sowaka-punch-sync.ps1') -Destination $dir -Force
@{ apiBase = $ApiBase; deviceKey = $DeviceKey; sqlConnectionString = $SqlConnectionString } | ConvertTo-Json | Set-Content -Path (Join-Path $dir 'config.json') -Encoding UTF8

$name = 'Sowaka Punch Sync'
$script = Join-Path $dir 'sowaka-punch-sync.ps1'
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $EveryMinutes)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`""
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  "Installed: runs every $EveryMinutes minutes, whether or not $user is signed in."
}
catch {
  # No window every 15 minutes: start PowerShell through a hidden script host.
  $launcher = Join-Path $dir 'run-hidden.vbs'
  "CreateObject(`"WScript.Shell`").Run `"powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"`"$script`"`"`", 0, False" | Set-Content -Path $launcher -Encoding ASCII
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$launcher`""
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  "Installed: runs every $EveryMinutes minutes while $user is signed in (an administrator can make it run without sign-in)."
}
