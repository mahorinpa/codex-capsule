function Get-CapsuleMessages([string]$Language) {
  if ($Language -eq 'auto') {
    $culture = (Get-UICulture).Name
    if ($culture -notmatch '^zh' -and (Get-Culture).Name -match '^zh') { $culture = (Get-Culture).Name }
    if ($culture -notmatch '^zh' -and (Get-Command Get-WinUserLanguageList -ErrorAction SilentlyContinue)) {
      try {
        $preferred = (Get-WinUserLanguageList -ErrorAction Stop | Select-Object -First 1).LanguageTag
        if ($preferred -match '^zh') { $culture = $preferred }
      } catch {}
    }
    $Language = if ($culture -match '^zh-(Hant|HK|TW|MO)') { 'zh-TW' } elseif ($culture -match '^zh') { 'zh-CN' } else { 'en' }
  }
  if ($Language -eq 'zh-CN') {
    return @{lang=$Language; check='正在检查安装包、Codex 和 Node.js…'; ready='检查通过，尚未修改安装。'; install='正在安装当前用户的无窗口登录任务…'; installed='安装完成'; verified='已在输入框验证胶囊。'; waiting='监视器已启动，尚未验证内嵌。完全退出再正常打开 Codex，进入对话后检查。'; paused='自动重开处于暂停状态，已保留你的设置。'; notice='使用本机调试端口。下次冷启动时 Codex 可能自动重开一次。'; removed='登录任务已移除。完全退出 Codex 后调试端口关闭。已保留安装文件、日志及速度历史。'; failed='操作失败'; node='请安装 Node.js 22.4 或更新版本，并确保 node.exe 在 PATH 中。'; desktop='未找到 Microsoft Store 版 Codex。'; bad='安装包缺少文件，请重新完整解压'; busy='其他安装或卸载操作正在进行。'; conflict='同名登录任务属于其他安装，未修改。'}
  }
  if ($Language -eq 'zh-TW') {
    return @{lang=$Language; check='正在檢查安裝套件、Codex 與 Node.js…'; ready='檢查通過，尚未變更安裝。'; install='正在為目前使用者安裝無視窗登入工作…'; installed='安裝完成'; verified='已在輸入框驗證膠囊。'; waiting='監視程式已啟動，尚未驗證內嵌。完全結束後重新開啟 Codex，進入對話後檢查。'; paused='自動重新啟動已暫停，已保留你的設定。'; notice='使用本機偵錯連接埠。下次冷啟動時 Codex 可能自動重開一次。'; removed='已移除登入工作。完全結束 Codex 後偵錯連接埠會關閉。保留安裝檔案、記錄檔及速度歷史。'; failed='操作失敗'; node='請安裝 Node.js 22.4 或更新版本，並確認 node.exe 位於 PATH。'; desktop='找不到 Microsoft Store 版 Codex。'; bad='安裝套件缺少檔案，請重新完整解壓縮'; busy='其他安裝或解除安裝操作正在進行。'; conflict='同名登入工作屬於其他安裝，未變更。'}
  }
  return @{lang='en'; check='Checking package, Codex and Node.js…'; ready='Checks passed. No installation changes made.'; install='Installing the windowless logon task for this user…'; installed='Installation complete'; verified='Verified the capsule in the composer.'; waiting='Watcher running. Embedding has not been verified. Fully quit Codex, reopen it and enter a chat.'; paused='Automatic relaunch is paused. Your setting was preserved.'; notice='Uses a local debugging port. Codex may reopen once on the next cold start.'; removed='Logon task removed. Fully quit Codex to close the port. Files, logs and speed history were retained.'; failed='Operation failed'; node='Install Node.js 22.4 or later and add node.exe to PATH.'; desktop='Microsoft Store Codex was not found.'; bad='Missing package file. Extract the entire ZIP'; busy='Another install or uninstall is in progress.'; conflict='An unrelated logon task has the same name. No changes made.'}
}

function Read-CapsuleResponse([string]$Path) {
  $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
  if ($raw -notmatch '^\s*\{') { throw 'Expected a JSON object.' }
  $cfg = $raw | ConvertFrom-Json
  if ($cfg -isnot [pscustomobject] -or ($cfg.PSObject.Properties.Name | Where-Object { $_ -notin 'schemaVersion','language','verifySeconds' }) -or
      $cfg.schemaVersion -isnot [int] -and $cfg.schemaVersion -isnot [long] -or $cfg.schemaVersion -ne 1 -or
      $cfg.language -isnot [string] -or $cfg.language -notin 'auto','en','zh-CN','zh-TW' -or
      ($cfg.verifySeconds -isnot [int] -and $cfg.verifySeconds -isnot [long]) -or $cfg.verifySeconds -lt 0 -or $cfg.verifySeconds -gt 60) {
    throw 'Invalid response file. Expected schemaVersion 1, language auto/en/zh-CN/zh-TW, verifySeconds 0..60.'
  }
  return $cfg
}

function Get-CapsuleTask([string]$Root) {
  $existing = Get-ScheduledTask -TaskPath '\' -ErrorAction Stop | Where-Object TaskName -eq 'CodexCapsuleWatcher'
  if (!$existing) { return }
  $actions = @($existing.Actions)
  $legacy = $actions[0].Execute -match '\\powershell.exe$' -and $actions[0].Arguments -like ('*"' + (Join-Path $Root 'CodexCapsuleWatcher.ps1') + '"*')
  if ($actions.Count -ne 1 -or (!$legacy -and $actions[0].Execute -ne (Join-Path $Root 'CapsuleBackground.exe'))) { throw $msg.conflict }
  return $existing
}

function Wait-CapsuleReady($Started, $LogDir, $Seconds) {
  $file = Join-Path $LogDir 'watcher.log'
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  $watcherId = 0
  do {
    Start-Sleep -Milliseconds 250
    $lines = Get-Content -LiteralPath $file -Tail 20 -ErrorAction SilentlyContinue
    foreach ($line in $lines) {
      if ($line -notmatch '^(\S+) (.+)$') { continue }
      $body = $Matches[2]
      $stamp = [DateTimeOffset]::MinValue
      if (![DateTimeOffset]::TryParse($Matches[1],[ref]$stamp) -or $stamp.UtcDateTime -lt $Started) { continue }
      if (!$watcherId -and $body -match '^Automatic embedding enabled watcher=(\d+)$') {
        $watcherId = [int]$Matches[1]
        $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
      }
      if ($watcherId -and $body -match '^Verified inline capsule in Codex pid=(\d+)$' -and
          (Get-Process -Id $Matches[1] -ErrorAction SilentlyContinue) -and (Get-Process -Id $watcherId -ErrorAction SilentlyContinue)) { return 'verified' }
    }
    if ($watcherId -and !(Get-Process -Id $watcherId -ErrorAction SilentlyContinue)) { break }
    # Keep polling throughout verifySeconds even if the desktop is still launching.
  } while ([DateTime]::UtcNow -lt $deadline)
  if (!$watcherId -or !(Get-Process -Id $watcherId -ErrorAction SilentlyContinue)) { throw "Watcher failed. See $LogDir\startup.err.log" }
  return 'waiting'
}
