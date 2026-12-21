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
$debugArguments = @('--remote-debugging-address=127.0.0.1','--remote-debugging-port=0')
$profile = $env:CODEX_SWITCHER_CAPSULE_PROFILE
$profileOption = $null
if ($profile) {
  if (-not [System.IO.Path]::IsPathRooted($profile) -or
      (Join-Path $profile 'codex') -ne $env:CODEX_HOME) {
    throw 'The Capsule profile requires an absolute path and a matching CODEX_HOME.'
  }
  $desktop = Join-Path $profile 'desktop'
  $profileOption = '--user-data-dir="' + $desktop + '"'
  $debugArguments += $profileOption
  $portFile = Join-Path $desktop 'DevToolsActivePort'
}
$env:CODEX_CDP_PORT_FILE = $portFile
if ($RunCodex -or $Plan) {
  $install = Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object -First 1 -ExpandProperty InstallLocation
  $exe = if ($install) { Join-Path $install 'app\ChatGPT.exe' } else { $null }
  if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Could not locate the installed Codex Desktop executable.' }
}
if ($Plan) {
  [pscustomobject]@{ Executable = $exe; Arguments = $debugArguments; PortFile = $portFile } | ConvertTo-Json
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
$codex = Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" -ErrorAction SilentlyContinue |
  Where-Object {
    $_.ExecutablePath -eq $exe -and $_.CommandLine -notmatch '(?:\s|")--type=' -and
    $(if ($profileOption) {
      $_.CommandLine -match ('\s' + [regex]::Escape($profileOption) + '(?:\s|$)')
    } else {
      $_.CommandLine -notmatch '(?:\s|")--user-data-dir='
    })
  } | Select-Object -First 1
if ($codex -and $codex.CommandLine -notmatch '--remote-debugging-port=0(?:\s|$)') {
  $message = 'Codex is already running without the Capsule launch parameters. Quit Codex completely, then open Codex Capsule. Your current window was left running.'
  if ($Notify -and -not $StopAfterLaunch -and [Environment]::UserInteractive) {
    $null = (New-Object -ComObject WScript.Shell).Popup($message, 0, 'Codex Capsule', 48)
  }
  throw $message
}
if (-not $codex) {
  if ($profileOption) { New-Item -ItemType Directory -Force -Path $desktop | Out-Null }
  Start-Process -FilePath $exe -ArgumentList $debugArguments -WindowStyle Normal
}
$watcher = Join-Path $root 'CodexCapsuleWatcher.ps1'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
Start-CapsuleBackgroundProcess $powershell ('-NoProfile -NonInteractive -File "' + $watcher + '"')
if ($StopAfterLaunch) { exit 0 }
Write-Host 'Codex started with a loopback DevTools port. Keep this launcher available for the next restart.'
