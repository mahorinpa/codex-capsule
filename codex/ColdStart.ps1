# Cold launches only. These functions are shared by the watcher and its tests.
function Get-CapsuleLaunchKind {
  param([string]$Line, [string]$Executable, [string]$Desktop)
  if (!$Line -or !$Executable) { return 'Unknown' }
  $prefix = [regex]::Escape($Executable)
  if ($Line -notmatch ('^\s*(?:"'+$prefix+'"|'+$prefix+')(?=\s|$)(.*)$')) { return 'Unknown' }
  $argsText = $Matches[1].Trim()
  if ($argsText -match '(?:^|\s)"?--type(?:=|\s)') { return 'Child' }
  if ($Desktop) {
    $escaped = [regex]::Escape($Desktop)
    $pattern = '(?:^|\s)(?:"--user-data-dir='+$escaped+'"|--user-data-dir=(?:"'+$escaped+'"|'+$escaped+'))(?=\s|$)'
    if ($argsText -notmatch $pattern) { return 'OtherProfile' }
    $argsText = ($argsText -replace $pattern,' ').Trim()
  } elseif ($argsText -match '(?:^|\s)"?--user-data-dir(?:=|\s)') { return 'OtherProfile' }
  if (!$argsText) { return 'Plain' }
  if ($argsText -match '(?:^|\s)--remote-debugging-port=0(?:\s|$)' -and
      $argsText -notmatch '--remote-debugging-address=(?!127\.0\.0\.1(?:\s|$))') { return 'Debug' }
  return 'Custom'
}

function Get-CapsuleLaunchDecision {
  param([string]$Kind, [int]$Roots, [double]$AgeMs, [bool]$PredatesWatcher, [bool]$Enabled,
        [bool]$CoolingDown, [bool]$Paused, [double]$IdleMs = -1)
  if ($Kind -eq 'Debug') { return 'Attach' }
  if ($Kind -ne 'Plain' -or !$Enabled) { return 'Ignore' }
  if ($PredatesWatcher -or $AgeMs -lt 0 -or $AgeMs -gt 8000 -or ($AgeMs -gt 3500 -and $IdleMs -lt $AgeMs)) { return 'Existing' }
  if ($Roots -ne 1 -or $Paused -or $CoolingDown) { return 'Protected' }
  return 'Restart'
}

function Get-CapsuleRoots {
  param([string]$Executable,[string]$Desktop)
  $session = [Diagnostics.Process]::GetCurrentProcess().SessionId
  $items = Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe' AND SessionId=$session" -ErrorAction Stop
  foreach ($item in $items) {
    if ($item.ExecutablePath -ne $Executable) { continue }
    $kind = Get-CapsuleLaunchKind $item.CommandLine $Executable $Desktop
    if ($kind -in @('Child','OtherProfile')) { continue }
    $process = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
    if (!$process -or $process.Path -ne $Executable -or $process.HasExited) { continue }
    if ([math]::Abs(($process.StartTime - $item.CreationDate).TotalMilliseconds) -gt 1) { continue }
    [pscustomobject]@{ Process=$process; Kind=$kind; Born=$process.StartTime.ToUniversalTime() }
  }
}

function Get-CapsuleAge($Instance) {
  return ([DateTime]::UtcNow - $Instance.Born).TotalMilliseconds
}

function Restart-ColdCodex {
  param($Instance, [string]$Executable, [string]$Desktop, [string]$PauseFile)
  $p = $Instance.Process
  # Slow discovery is accepted only if there was no input since launch. A slow package can
  # take longer to show its first window. Never call RM while it is headless.
  $initialAge = Get-CapsuleAge $Instance
  $firstWindow = [Diagnostics.Stopwatch]::StartNew()
  while (!$p.HasExited -and $firstWindow.ElapsedMilliseconds -lt 12000) {
    $p.Refresh()
    if ($p.MainWindowHandle -ne [IntPtr]::Zero) { break }
    if (Test-Path -LiteralPath $PauseFile) { return 'Paused' }
    Start-Sleep -Milliseconds 50
  }
  if ($p.HasExited -or $p.MainWindowHandle -eq [IntPtr]::Zero) { return 'NoWindow' }
  $windowHandle = $p.MainWindowHandle
  $firstWindow.Restart()
  $roots = @(Get-CapsuleRoots $Executable $Desktop)
  $p.Refresh()
  if ($roots.Count -ne 1 -or $roots[0].Kind -ne 'Plain' -or
      $roots[0].Process.Id -ne $p.Id -or $roots[0].Born -ne $Instance.Born -or
      $firstWindow.ElapsedMilliseconds -gt 1400 -or $p.HasExited -or $p.MainWindowHandle -ne $windowHandle -or
      (Test-Path -LiteralPath $PauseFile) -or !(Test-Path -LiteralPath $Executable -PathType Leaf)) { return 'Protected' }
  $launch = @('--remote-debugging-address=127.0.0.1','--remote-debugging-port=0')
  if ($Desktop) { $launch += '--user-data-dir="' + $Desktop + '"' }
  $age = Get-CapsuleAge $Instance
  if (($initialAge -gt 3500 -or $age -gt 3500) -and
      [CodexCapsule.ColdStart]::IdleMilliseconds() -lt $age) { return 'Protected' }
  $status = [CodexCapsule.ColdStart]::RequestExit($p)
  if ($status -ne 0) { return "Declined code=$status" }
  if (!$p.WaitForExit(1800)) { return "Declined code=$status" }
  # Only restart the exact Store application. No arbitrary command line forwarding.
  $next = Start-Process -FilePath $Executable -ArgumentList $launch -PassThru -WindowStyle Normal
  return "Reopened pid=$($next.Id) code=$status"
}
