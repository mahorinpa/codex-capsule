param([ValidateSet('auto','en','zh-CN','zh-TW')][string]$Language='auto',[switch]$Json)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$locked=$false
$mutex=$null
$result=[ordered]@{ok=$false; action='uninstall'; restored=0; error=$null}
try {
. (Join-Path $PSScriptRoot 'codex\Setup.ps1')
$msg=Get-CapsuleMessages $Language
$mutex=New-Object Threading.Mutex($false,'Local\CodexCapsuleSetup')
try { $locked=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked=$true }
if (!$locked) { throw $msg.busy }
$existing=Get-CapsuleTask (Join-Path $env:LOCALAPPDATA 'CodexCapsule\app')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'codex\WatcherControl.ps1')
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$taskName = 'CodexCapsuleWatcher'
$command = (Get-ItemProperty -LiteralPath $runKey -ErrorAction SilentlyContinue).CodexCapsuleWatcher
if ($command -match 'CodexCapsuleWatcher[.]ps1') {
  Remove-ItemProperty -Path $runKey -Name 'CodexCapsuleWatcher'
}
Stop-InstalledCapsuleWatcher
if ($existing) { Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false }
$shell = New-Object -ComObject WScript.Shell
$roots = @(
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
  ([Environment]::GetFolderPath('Desktop'))
)
$shortcut = Join-Path $roots[0] 'Codex Capsule.lnk'
if ((Test-Path -LiteralPath $shortcut) -and $shell.CreateShortcut($shortcut).Arguments -match 'Start-CodexCapsule[.]ps1') {
  Remove-Item -LiteralPath $shortcut
}
$restored = 0
foreach ($path in $roots) {
  foreach ($backup in (Get-ChildItem -LiteralPath $path -Filter '*.lnk.codex-capsule.bak' -Recurse -ErrorAction SilentlyContinue)) {
    $target = $backup.FullName.Substring(0, $backup.FullName.Length - '.codex-capsule.bak'.Length)
    if (!(Test-Path -LiteralPath $target)) {continue}
    $link=$shell.CreateShortcut($target)
    if ($link.TargetPath -notmatch '\\OpenAI[.]Codex_.*\\app\\ChatGPT[.]exe$' -or $link.Arguments -notmatch '--remote-debugging-port=0') {continue}
    Copy-Item -LiteralPath $backup.FullName -Destination $target -Force
    Remove-Item -LiteralPath $backup.FullName -Force
    $restored++
  }
}
$result.restored=$restored
$result.ok=$true
if (!$Json) { Write-Host $msg.removed }
} catch {
  $result.error=$_.Exception.Message
  if (!$Json) { Write-Host "$($msg.failed) $($result.error)" -ForegroundColor Red }
} finally {
  if ($locked) { $mutex.ReleaseMutex() }
  if ($mutex) { $mutex.Dispose() }
}
if ($Json) { $result | ConvertTo-Json -Compress }
if (!$result.ok) { exit 1 }
