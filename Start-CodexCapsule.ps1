param(
  [switch]$RunCodex,
  [switch]$Notify,
  [switch]$StopAfterLaunch,
  [switch]$Plan
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Split-Path -Parent $MyInvocation.MyCommand.Path)).Path
$server = Join-Path $root 'codex\codex_server.mjs'
$appData = $env:APPDATA
if ([string]::IsNullOrWhiteSpace($appData)) { $appData = Join-Path $env:USERPROFILE 'AppData\Roaming' }
$portFile = Join-Path $appData 'Codex\web\Codex\DevToolsActivePort'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) { throw 'Node.js 22 or newer is required.' }
. (Join-Path $root 'codex\ColdStart.ps1')
$desktop = ''
$profile = $env:CODEX_SWITCHER_CAPSULE_PROFILE
if ($profile) {
  if (-not [System.IO.Path]::IsPathRooted($profile) -or
      (Join-Path $profile 'codex') -ne $env:CODEX_HOME) {
    throw 'The Capsule profile requires an absolute path and a matching CODEX_HOME.'
  }
  $desktop = Join-Path $profile 'desktop'
  $portFile = Join-Path $desktop 'DevToolsActivePort'
}
$env:CODEX_CDP_PORT_FILE = $portFile
if ($RunCodex -or $Plan) {
  $target = Resolve-CapsuleTarget
  $exe = $target.Executable
  $debugArguments = @(Get-CapsuleArguments $desktop)
}
if ($Plan) {
  [pscustomobject]@{ Executable = $exe; AppId = $target.AppId; Arguments = $debugArguments; PortFile = $portFile } | ConvertTo-Json
  return
}
function Start-CapsuleBackgroundProcess($file, $arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $file
  $info.Arguments = $arguments
  $info.WorkingDirectory = $root
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  [Diagnostics.Process]::Start($info).Dispose()
}
if (-not $RunCodex) {
  Start-CapsuleBackgroundProcess $nodeCommand.Source ('"' + $server + '"')
  Write-Host "Started Codex Capsule sidecar. CDP port file: $portFile"
  exit 0
}
Add-Type -Path (Join-Path $root 'codex\ColdStart.cs')
$roots = @(Get-CapsuleRoots $exe $desktop)
if ($roots.Count -gt 1 -or ($roots.Count -and $roots[0].Kind -ne 'Debug')) {
  $message = 'Codex is already running without the Capsule launch parameters. Quit Codex completely, then open Codex Capsule. Your current window was left running.'
  if ($Notify -and -not $StopAfterLaunch -and [Environment]::UserInteractive) {
    $null = (New-Object -ComObject WScript.Shell).Popup($message, 0, 'Codex Capsule', 48)
  }
  throw $message
}
if (!$roots.Count) {
  if ($desktop) { New-Item -ItemType Directory -Force -Path $desktop | Out-Null }
  $manager = New-CapsuleManager $target $desktop
  try { $result = Start-CapsuleRegistered $manager $target $desktop }
  finally { $manager.Dispose() }
  Write-Host "source=manual $result"
  if ($result -notlike 'Registered *') { throw "Capsule launch failed: $result" }
} else {
  $identity = Get-CapsuleIdentity $roots[0].Process $target
  if ($identity.State -ne 'Ready') { Write-Warning "Existing instance identity=$($identity.State). Quit and reopen through the registered app." }
}
$watcher = Join-Path $root 'CodexCapsuleWatcher.ps1'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
Start-CapsuleBackgroundProcess $powershell ('-NoProfile -NonInteractive -File "' + $watcher + '"')
if ($StopAfterLaunch) { exit 0 }
Write-Host 'Codex started with a loopback DevTools port. Keep this launcher available for the next restart.'
