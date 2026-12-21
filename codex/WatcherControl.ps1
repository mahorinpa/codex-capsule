function Stop-InstalledCapsuleWatcher {
  $signal = $null
  if ([Threading.EventWaitHandle]::TryOpenExisting('Local\CodexCapsuleWatcher-Exit',[ref]$signal)) {
    try { $null = $signal.Set() } finally { $signal.Dispose() }
  }
  $lock = New-Object Threading.Mutex($false, 'Local\CodexCapsuleWatcher')
  try {
    $ok = $false
    try { $ok = $lock.WaitOne(15000) } catch [Threading.AbandonedMutexException] { $ok = $true }
    if (!$ok) { throw 'A previous watcher is still running. Exit the old watcher or sign out before upgrading.' }
    $lock.ReleaseMutex()
  } finally { $lock.Dispose() }
}
