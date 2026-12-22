param(
  [string]$InstallRoot = '', [switch]$PatchShortcuts,
  [string]$ResponseFile = '', [switch]$CheckOnly, [switch]$Json,
  [ValidateSet('auto','en','zh-CN','zh-TW')][string]$Language = 'auto'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$mutex = $null
$locked = $false
$result = [ordered]@{ok=$false; action='install'; version=$null; language=$null; watcher='unchecked'; embedding='unchecked'; paused=$false; backup=$null; error=$null}
if ($CheckOnly) { $result.action='check' }
try {
  . (Join-Path $PSScriptRoot 'codex\Setup.ps1')
  $msg = Get-CapsuleMessages $Language
  $source = if ($InstallRoot) { (Resolve-Path -LiteralPath $InstallRoot).Path } else { $PSScriptRoot }
  $seconds = 15
  if ($ResponseFile) {
    $cfg = Read-CapsuleResponse $ResponseFile
    if (!$PSBoundParameters.ContainsKey('Language')) { $msg = Get-CapsuleMessages $cfg.language }
    $seconds = $cfg.verifySeconds
  }
  $result.language = $msg.lang
  if (!$Json) { Write-Host $msg.check }
  if ($env:CODEX_SWITCHER_CAPSULE_PROFILE) { throw 'Run the installer outside the isolated test profile.' }
  $logDir = Join-Path $env:LOCALAPPDATA 'CodexCapsule'
  $root = Join-Path $logDir 'app'
  $hostExe = Join-Path $root 'CapsuleBackground.exe'
  $taskName = 'CodexCapsuleWatcher'
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $result.paused = Test-Path -LiteralPath (Join-Path $logDir 'pause-auto-embed')
  $required = @(
    'CodexCapsuleWatcher.ps1'
    'Install-CodexCapsule.ps1'
    'Install.cmd'
    'Get-CapsuleStatus.ps1'
    'LICENSE'
    'README.md'
    'README.en.md'
    'README.zh-CN.md'
    'README.zh-TW.md'
    'Start-CodexCapsule.cmd'
    'Start-CodexCapsule.ps1'
    'Uninstall-CodexCapsule.ps1'
    'Uninstall.cmd'
    'agy-capsule/README.codex.md'
    'agy-capsule/THIRD-PARTY-NOTICES.md'
    'agy-capsule/agy_capsule/agent_entry.mjs'
    'agy-capsule/agy_capsule/bg_wallpaper.mjs'
    'agy-capsule/agy_capsule/bubble_colors.mjs'
    'agy-capsule/agy_capsule/cloud_telemetry.mjs'
    'agy-capsule/agy_capsule/conversation_timeline.mjs'
    'agy-capsule/agy_capsule/deck_injector.mjs'
    'agy-capsule/agy_capsule/desktop_pet.mjs'
    'agy-capsule/agy_capsule/effort_bar.mjs'
    'agy-capsule/agy_capsule/effort_upstream.mjs'
    'agy-capsule/agy_capsule/errors.mjs'
    'agy-capsule/agy_capsule/gemini_resets.mjs'
    'agy-capsule/agy_capsule/input_pet.mjs'
    'agy-capsule/agy_capsule/launch_panel.mjs'
    'agy-capsule/agy_capsule/loopback_fetch.mjs'
    'agy-capsule/agy_capsule/metrics.mjs'
    'agy-capsule/agy_capsule/model_picker.mjs'
    'agy-capsule/agy_capsule/motion_themes.mjs'
    'agy-capsule/agy_capsule/quota_history_ui.mjs'
    'agy-capsule/agy_capsule/quota_scheduler.mjs'
    'agy-capsule/agy_capsule/turn_metrics.mjs'
    'agy-capsule/agy_capsule/turn_ui.mjs'
    'agy-capsule/agy_capsule/ui.mjs'
    'agy-capsule/agy_capsule/usage_ui.mjs'
    'codex/Background.cs'
    'codex/ColdStart.cs'
    'codex/ColdStart.ps1'
    'codex/ColdStart.test.ps1'
    'codex/Setup.ps1'
    'codex/Update.ps1'
    'codex/Runtime.ps1'
    'codex/runtime_update.mjs'
    'codex/runtime_update.test.mjs'
    'codex/updater.mjs'
    'codex/version_check.mjs'
    'codex/update_archive.mjs'
    'codex/updater.test.mjs'
    'codex/WatcherControl.ps1'
    'codex/astra.test.mjs'
    'codex/codex_browser.test.mjs'
    'codex/codex_footer.test.mjs'
    'codex/codex_host.mjs'
    'codex/codex_injector.test.mjs'
    'codex/codex_limits.mjs'
    'codex/codex_reader.mjs'
    'codex/codex_reader.test.mjs'
    'codex/codex_server.mjs'
    'codex/context_limits.mjs'
    'docs/DEVELOPMENT.md'
    'docs/assets/en.png'
    'docs/assets/hero-en.gif'
    'docs/assets/hero-zh-CN.gif'
    'docs/assets/hero-zh-TW.gif'
    'docs/assets/logo.svg'
    'docs/assets/zh-CN.png'
    'docs/assets/zh-TW.png'
    'docs/windows-install.md'
    'install.response.json'
    'package.json'
  )
  foreach ($leaf in $required) {
    if (!(Test-Path -LiteralPath (Join-Path $source $leaf) -PathType Leaf)) { throw "$($msg.bad) - $leaf" }
  }
  foreach ($leaf in $required) {
    if ($leaf -notlike '*.ps1') { continue }
    $tokens=$errors=$null
    $null = [Management.Automation.Language.Parser]::ParseFile((Join-Path $source $leaf),[ref]$tokens,[ref]$errors)
    if ($errors.Count) { throw "Invalid PowerShell script $leaf at line $($errors[0].Extent.StartLineNumber)" }
  }
  $manifest = Get-Content (Join-Path $source 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.name -ne 'codex-capsule') { throw 'Invalid package' }
  $result.version = $manifest.version
  $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (!$node) { throw $msg.node }
  & $node -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<22 || (a===22 && b<4) || typeof WebSocket!=='function' || typeof URL.canParse!=='function') process.exit(1)"
  if ($LASTEXITCODE -ne 0) { throw $msg.node }
  $package = Get-AppxPackage -Name OpenAI.Codex | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' | Select-Object -First 1
  if (!$package -or !(Test-Path -LiteralPath (Join-Path $package.InstallLocation 'app\ChatGPT.exe'))) { throw $msg.desktop }
  $result.desktopVersion = [string]$package.Version
  . (Join-Path $source 'codex\WatcherControl.ps1')
  $mutex = New-Object Threading.Mutex($false, 'Local\CodexCapsuleSetup')
  try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
  if (!$locked) { throw $msg.busy }
  $previous = Get-CapsuleTask $root
  $previousXml = if ($previous) { Export-ScheduledTask -TaskName $taskName -TaskPath '\' }
  $previousRunning = $previous.State -eq 'Running'
  if (Test-Path -LiteralPath $root) {
    if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Installation directory is a link.' }
    if (!(Test-Path -LiteralPath (Join-Path $root 'CodexCapsuleWatcher.ps1'))) { throw "Unrecognized directory: $root" }
  }
  Add-Type -Path (Join-Path $source 'codex\ColdStart.cs')
  & $node --check (Join-Path $source 'codex\codex_server.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Invalid server module.' }
  if ($CheckOnly) {
    Add-Type -Path (Join-Path $source 'codex\Background.cs')
    $result.ok = $true
    if (!$Json) { Write-Host $msg.ready }
  } else {
    if (!$Json) { Write-Host $msg.notice; Write-Host $msg.install }
    $id = [guid]::NewGuid().ToString('N')
    $stage = Join-Path $logDir "stage-$id"
    $backup = Join-Path $logDir "previous-$id"
    $replaced = $false
    $stopped = $false
    $registered = $false
    try {
      New-Item -ItemType Directory -Path $stage -Force | Out-Null
      foreach ($leaf in $required) {
        $dest = Join-Path $stage $leaf
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
        Copy-Item -LiteralPath (Join-Path $source $leaf) -Destination $dest
      }
      Set-Content -LiteralPath (Join-Path $stage 'first-run.lang') -Value $msg.lang -Encoding ASCII
      Add-Type -Path (Join-Path $stage 'codex\Background.cs') -OutputAssembly (Join-Path $stage 'CapsuleBackground.exe') -OutputType WindowsApplication
      Push-Location -LiteralPath $stage
      try {
        & $node --input-type=module -e "import './codex/codex_reader.mjs';import './codex/context_limits.mjs';import './codex/updater.mjs';import './codex/version_check.mjs';import './codex/update_archive.mjs';import './agy-capsule/agy_capsule/deck_injector.mjs'"
        if ($LASTEXITCODE -ne 0) { throw 'Invalid runtime modules.' }
      } finally { Pop-Location }
      $liveDesktop = $null
      $statusFile = Join-Path $logDir 'status.json'
      if ($Json -and (Split-Path $source -Leaf) -eq 'release' -and
          (Split-Path (Split-Path $source -Parent) -Leaf) -match '^codex-capsule-[a-zA-Z0-9]{6}$' -and
          (Test-Path -LiteralPath $statusFile)) {
        $prior = Get-Content -LiteralPath $statusFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($prior.verified -and $prior.desktopPid) {
          $client = Get-Process -Id $prior.desktopPid -ErrorAction SilentlyContinue
          if ($client -and $client.StartTime.ToUniversalTime().Ticks.ToString() -eq $prior.desktopStart) { $liveDesktop = $client }
        }
      }
      Stop-InstalledCapsuleWatcher
      $stopped = $true
      foreach ($old in (Get-Process -Name CapsuleBackground -ErrorAction SilentlyContinue)) {
        if ($old.Path -ne $hostExe -or $old.WaitForExit(5000)) { continue }
        # v0.3.9 can wait indefinitely for inherited log pipes after its watcher
        # has exited. Only release this installation's idle legacy host.
        $legacy = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        $last = Get-Content -LiteralPath (Join-Path $logDir 'status.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($legacy.name -ne 'codex-capsule' -or $legacy.version -ne '0.3.9' -or
            $last.state -ne 'stopped' -or $last.version -ne '0.3.9' -or !$last.watcherPid -or
            (Get-Process -Id $last.watcherPid -ErrorAction SilentlyContinue)) {
          throw 'Previous Capsule host is still exiting.'
        }
        if (!$old.HasExited) { $old.Kill() }
        if (!$old.WaitForExit(3000)) { throw 'Previous Capsule host is still exiting.' }
      }
      if (Test-Path -LiteralPath $root) {
        [IO.Directory]::Move($root,$backup)
        $result.backup = $backup
      }
      [IO.Directory]::Move($stage,$root)
      $replaced = $true
      $taskAction = New-ScheduledTaskAction -Execute $hostExe -WorkingDirectory $root
      $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User ($env:USERDOMAIN + '\' + $env:USERNAME)
      $taskSettings = New-ScheduledTaskSettingsSet -Hidden -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
      $taskPrincipal = New-ScheduledTaskPrincipal -UserId ($env:USERDOMAIN + '\' + $env:USERNAME) -LogonType Interactive -RunLevel Limited
      Register-ScheduledTask -TaskName $taskName -Action $taskAction -Trigger $taskTrigger -Settings $taskSettings -Principal $taskPrincipal -Force | Out-Null
      $registered = $true
      $started = [DateTime]::UtcNow
      Start-ScheduledTask -TaskName $taskName -TaskPath '\'
      $verificationWindow = if ($liveDesktop) { [Math]::Max(20,[int]$seconds) } else { $seconds }
      $result.embedding = Wait-CapsuleReady $started $logDir $verificationWindow
      if ($liveDesktop -and !$liveDesktop.HasExited -and $result.embedding -ne 'verified') {
        throw 'Hot update could not verify the composer. Restoring previous version.'
      }
      $result.watcher = 'running'
    } catch {
      $failure = $_
      if ($registered) {
        Stop-InstalledCapsuleWatcher
        Stop-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
        foreach ($hostProcess in (Get-Process -Name CapsuleBackground -ErrorAction SilentlyContinue)) {
          if ($hostProcess.Path -eq $hostExe -and !$hostProcess.WaitForExit(5000)) {
            throw "Cannot roll back while new host is exiting. Backup: $backup"
          }
        }
      }
      if ($replaced) { [IO.Directory]::Move($root,$stage) }
      if ($result.backup) { [IO.Directory]::Move($backup,$root); $result.backup=$null }
      if ($registered) {
        if ($previousXml) { Register-ScheduledTask -TaskName $taskName -Xml $previousXml -Force | Out-Null }
        else { Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false }
      }
      if ($stopped -and $previousRunning -and $liveDesktop) {
        # The restored updater reads this receipt on startup, before its worker returns.
        try {
          @{target=$result.version;status='failed';phase='rollback'} | ConvertTo-Json |
            Set-Content -LiteralPath (Join-Path $logDir 'update-result.json') -Encoding UTF8
        } catch { Write-Verbose 'Unable to persist rollback notice' }
      }
      if ($stopped -and $previousRunning) { Start-ScheduledTask -TaskName $taskName -TaskPath '\' }
      throw $failure
    } finally {
      if ((Test-Path -LiteralPath $stage) -and (Split-Path -Parent $stage) -eq $logDir -and (Split-Path -Leaf $stage) -eq "stage-$id") {
        Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
    $command = (Get-ItemProperty -LiteralPath $runKey -ErrorAction SilentlyContinue).CodexCapsuleWatcher
    if ($command -match 'CodexCapsuleWatcher[.]ps1') { Remove-ItemProperty -Path $runKey -Name $taskName }
    $shell = New-Object -ComObject WScript.Shell
    $shortcutRoots = @(
      (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
      ([Environment]::GetFolderPath('Desktop'))
    )
    if ($PatchShortcuts) {
      foreach ($path in $shortcutRoots) {
        foreach ($file in (Get-ChildItem -LiteralPath $path -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue)) {
          $link = $shell.CreateShortcut($file.FullName)
          if ($link.TargetPath -ne (Join-Path $package.InstallLocation 'app\ChatGPT.exe') -or $link.Arguments) { continue }
          $backup = $file.FullName + '.codex-capsule.bak'
          if (!(Test-Path -LiteralPath $backup)) { Copy-Item -LiteralPath $file.FullName -Destination $backup }
          $link.Arguments = '--remote-debugging-address=127.0.0.1 --remote-debugging-port=0'
          $link.Save()
        }
      }
    }
    # Preserve the optional, old one-pass entry on upgrade. Fresh installations
    # only need the official application and do not get a second Start Menu item.
    $shortcut = Join-Path $shortcutRoots[0] 'Codex Capsule.lnk'
    if (Test-Path -LiteralPath $shortcut) {
      $link = $shell.CreateShortcut($shortcut)
      if ($link.Arguments -match 'Start-CodexCapsule[.]ps1') {
        $link.WorkingDirectory = $root
        $link.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $root 'Start-CodexCapsule.ps1') + '" -RunCodex -Notify'
        $link.Save()
      }
    }
    $result.ok = $true
    if (!$Json) {
      Write-Host "$($msg.installed)  v$($result.version)  $root"
      Write-Host ($msg[$result.embedding])
      if ($result.paused) { Write-Host $msg.paused }
      if ($result.backup) { Write-Host $result.backup }
    }
  }
} catch {
  $result.error = $_.Exception.Message
  if (!$Json) { Write-Host "$($msg.failed)  $($result.error)" -ForegroundColor Red }
} finally {
  if ($locked) { $mutex.ReleaseMutex() }
  if ($mutex) { $mutex.Dispose() }
}
$result.installed = [bool]($result.ok -and !$CheckOnly)
$result.verified = [bool]($result.installed -and $result.embedding -eq 'verified')
$result.nextAction = if (!$result.ok) { 'fix_error' } elseif ($CheckOnly) { 'install' } elseif ($result.verified) { 'none' } elseif ($result.paused) { 'check_pause' } else { 'open_chat_after_restart' }
if ($result.installed) {
  $result.statusFile = Join-Path $logDir 'status.json'
  $result.message = $msg[$result.embedding]
  if (!$Json) { Write-Host $result.statusFile }
}
if ($Json) { $result | ConvertTo-Json -Compress }
if (!$result.ok) { exit 1 }

