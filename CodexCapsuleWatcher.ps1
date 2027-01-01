param([switch]$Once, [int]$IntervalSeconds = 2, [switch]$AutoEmbed)
$ErrorActionPreference = 'Stop'
$watchStarted = [DateTime]::UtcNow
$root = $PSScriptRoot
. (Join-Path $root 'codex\ColdStart.ps1')
$desktop = ''
$node = (Get-Command node.exe -ErrorAction Stop).Source
$server = Join-Path $root 'codex\codex_server.mjs'
$logDir = Join-Path $env:LOCALAPPDATA 'CodexCapsule'
$watcherLog = Join-Path $logDir 'watcher.log'
$relativePortPath = 'Codex\web\Codex\DevToolsActivePort'
$portPaths = @(
  (Join-Path $env:APPDATA $relativePortPath),
  (Join-Path $env:LOCALAPPDATA ('Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Roaming\' + $relativePortPath))
)
$mutexName = 'Local\CodexCapsuleWatcher'
if ($env:CODEX_SWITCHER_CAPSULE_PROFILE) {
  $profile = $env:CODEX_SWITCHER_CAPSULE_PROFILE
  if (![IO.Path]::IsPathRooted($profile)) { throw 'Expected an absolute test profile path.' }
  $desktop = Join-Path $profile 'desktop'
  $portPaths = @(Join-Path $profile 'desktop\DevToolsActivePort')
  $logDir = Join-Path $profile 'capsule'
  $watcherLog = Join-Path $logDir 'watcher.log'
  $hash = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($profile.ToLowerInvariant())
    $mutexName += '-' + [BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-', '')
  } finally { $hash.Dispose() }
}
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$ownsMutex = $false
$child = $null
$lastState = ''
$lastSignature = ''
$lastPortFile = ''
$lastPollStarted = [DateTime]::MinValue
$restartBlockedUntil = [DateTime]::MinValue
$pauseFile = Join-Path $logDir 'pause-auto-embed'
$stopSignal = New-Object System.Threading.EventWaitHandle($false, [Threading.EventResetMode]::AutoReset, ($mutexName + '-Exit'))
$tracked = $null
$lastDiscovery = [DateTime]::MinValue
$executable = ''
$packageChecked = [DateTime]::MinValue
$launchReported = $false

$lastReceipt = ''
$lastWrite = [DateTime]::MinValue
$version = (Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
function Save-CapsuleStatus([string]$State) {
  $client = if ($tracked -and !$tracked.Process.HasExited) { $tracked.Process }
  $worker = if ($child -and !$child.HasExited) { $child }
  if ($client) { $client.Refresh() }
  if ($State -eq 'verified' -and $client -and $client.MainWindowHandle -eq [IntPtr]::Zero) { $State = 'checking_composer' }
  if ($State -eq 'verified' -and (!$client -or !$worker)) { $State = 'waiting' }
  $receipt = "$State/$($client.Id)/$($worker.Id)"
  if ($receipt -eq $script:lastReceipt -and ([datetime]::UtcNow-$script:lastWrite).TotalSeconds -lt 15) { return }
  $path = Join-Path $logDir 'status.json'
  $packageInfo = if ($client) { $identity } else { $null }
  try {
    $record = [ordered]@{ version=$version; state=$State; verified=($State -eq 'verified')
      updatedUtc=[datetime]::UtcNow.ToString('o'); watcherPid=$PID; desktopPid=$client.Id; sidecarPid=$worker.Id
      watcherStart=(Get-Process -Id $PID).StartTime.ToUniversalTime().Ticks.ToString()
      desktopStart=$(if ($client) { $client.StartTime.ToUniversalTime().Ticks.ToString() })
      packageVerified=($State -ne 'stopped' -and $null -ne $client -and $identity.State -eq 'Ready')
      packageState=$packageInfo.State
      packageFullName=$packageInfo.Package
      applicationId=$packageInfo.AppId
      sidecarStart=$(if ($worker) { $worker.StartTime.ToUniversalTime().Ticks.ToString() })
    }
    [IO.File]::WriteAllText("$path.tmp",($record | ConvertTo-Json -Compress))
    if ([IO.File]::Exists($path)) { [IO.File]::Replace("$path.tmp",$path,"$path.bak"); [IO.File]::Delete("$path.bak") }
    else { [IO.File]::Move("$path.tmp",$path) }
    $script:lastReceipt = $receipt
    $script:lastWrite = [datetime]::UtcNow
  } catch { Write-Warning $_.Exception.Message }
}

function Write-WatcherLog([string]$Message) {
  Add-Content -ErrorAction SilentlyContinue -LiteralPath $watcherLog -Value "$(Get-Date -Format o) $Message" -Encoding UTF8
}

function Stop-CapsuleChild {
  if ($script:child -and -not $script:child.HasExited) {
    $script:child.Kill()
    $null = $script:child.WaitForExit(1500)
  }
  if ($script:child) { $script:child.Dispose() }
  $script:child = $null
}

function Find-CodexPortFile($codexProcesses) {
  foreach ($candidate in $portPaths) {
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
    $firstLine = Get-Content -LiteralPath $candidate -TotalCount 1 -ErrorAction SilentlyContinue
    $port = 0
    if (-not [int]::TryParse($firstLine, [ref]$port) -or $port -lt 1 -or $port -gt 65535) { continue }
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
    $local = @($listeners | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $codexProcesses.Id -contains $_.OwningProcess })
    $nonLocal = @($listeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1','::1') })
    if ($local.Count -gt 0 -and $nonLocal.Count -eq 0) { return $candidate }
  }
}

try {
  try { $ownsMutex = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
  if (-not $ownsMutex) { return }
  if (!$Once) {
    Add-Type -Path (Join-Path $root 'codex\Background.cs')
    . (Join-Path $root 'codex\Runtime.ps1')
    Set-CapsuleRuntime $root
    if (Test-Path -LiteralPath $activeFile) {
      try {
        $active = Get-Content -LiteralPath $activeFile -Raw -Encoding UTF8 | ConvertFrom-Json
        Set-CapsuleRuntime (Resolve-CapsuleSlot $active)
      } catch { Write-WatcherLog 'Invalid runtime pointer, using installed base' }
    }
  }
  if (!$Once) {
    Add-Type -Path (Join-Path $root 'codex\ColdStart.cs')
    if ($AutoEmbed) { Write-WatcherLog "Automatic embedding enabled watcher=$PID" }
  }
  do {
    if ($tracked -and $tracked.Process.HasExited) {
      $tracked.Process.Dispose()
      $tracked = $null
      $launchReported = $false
      $executable = ''
      $lastDiscovery = [DateTime]::MinValue
      Stop-CapsuleChild
    }
    if (!$tracked -and ([DateTime]::UtcNow - $lastDiscovery).TotalMilliseconds -ge 300) {
      $lastDiscovery = [DateTime]::UtcNow
      try {
        $desktopProcesses = @(Get-Process -Name ChatGPT -ErrorAction SilentlyContinue)
        if ($desktopProcesses.Count -and (!$executable -or !(Test-Path -LiteralPath $executable -PathType Leaf) -or
            ([DateTime]::UtcNow - $packageChecked).TotalSeconds -ge 60 -or
            ($desktopProcesses.Path -notcontains $executable -and ([DateTime]::UtcNow - $packageChecked).TotalSeconds -ge 2))) {
          $executable = ''
          $target = Resolve-CapsuleTarget
          $executable = $target.Executable
          $packageChecked = [DateTime]::UtcNow
        }
        $roots = @()
        if ($executable -and $desktopProcesses.Count) {
          $roots = @(Get-CapsuleRoots $executable $desktop)
        }
        if ($roots.Count) {
          $tracked = $roots[0]
          if (!$Once) {
            $identity = Get-CapsuleIdentity $tracked.Process $target
            Write-WatcherLog "source=watcher pid=$($tracked.Process.Id) identity=$($identity.State) package=$($identity.Package) app=$($identity.AppId)"
            if ($identity.State -notin @('Ready','NoPackage')) { $tracked.Kind = 'Custom' }
          }
          $age = Get-CapsuleAge $tracked
          $mountRetries = 0
          $idle = if ($AutoEmbed -and !$Once) { [CodexCapsule.ColdStart]::IdleMilliseconds() } else { -1 }
          $decision = Get-CapsuleLaunchDecision $tracked.Kind $roots.Count $age ($tracked.Born -lt $watchStarted) ($AutoEmbed -and !$Once) ([DateTime]::UtcNow -lt $restartBlockedUntil) (Test-Path -LiteralPath $pauseFile) $idle
          if (!$Once) { Write-WatcherLog ("Launch pid={0} kind={1} ageMs={2:N0} decision={3}" -f $tracked.Process.Id,$tracked.Kind,$age,$decision) }
          if ($decision -eq 'Restart') {
            try { $result = Restart-ColdCodex $tracked $executable $desktop $pauseFile }
            catch { $result = "RestartError hr=$($_.Exception.GetBaseException().HResult)" }
            $restartBlockedUntil = [DateTime]::UtcNow.AddSeconds(10)
            # Do not close a delayed plain recovery after a failed activation.
            if ($result -match '^(ActivationFailed|Unverified|RestartError|Ambiguous)') { $restartBlockedUntil = [DateTime]::UtcNow.AddSeconds(60) }
            Write-WatcherLog "Cold launch pid=$($tracked.Process.Id) $result"
          }
        }
      } catch {
        if ($lastState -ne 'Detection error') { Write-WatcherLog "Detection error: $($_.Exception.Message)" }
        $lastState = 'Detection error'
      }
    }
    $portFile = if ($tracked -and $tracked.Kind -eq 'Debug' -and !$tracked.Process.HasExited) { Find-CodexPortFile @($tracked.Process) }
    $state = if ($portFile) { 'Codex CDP available' } elseif ($tracked) { 'Waiting for a Codex launch with local CDP' } else { 'Waiting for Codex' }
    if ($lastState -ne $state) { Write-WatcherLog $state; $lastState = $state }
    if (!$Once) { Update-CapsuleRuntime }
    if ($portFile -and -not $Once) {
      $folders = @((Join-Path $runtime 'codex'), (Join-Path $runtime 'agy-capsule\agy_capsule'))
      $files = Get-ChildItem -LiteralPath $folders -File -Filter '*.mjs' -ErrorAction Stop
      $signature = (($files | Sort-Object FullName | ForEach-Object { "$($_.Name)|$($_.Length)|$($_.LastWriteTimeUtc.Ticks)" }) -join [Environment]::NewLine)
      if ($portFile -ne $lastPortFile -or $signature -ne $lastSignature) { Stop-CapsuleChild }
      $lastPortFile = $portFile
      $lastSignature = $signature
      if ((-not $child -or $child.HasExited) -and ([DateTime]::UtcNow - $lastPollStarted).TotalSeconds -ge 5) {
        Stop-CapsuleChild
        $env:CODEX_CDP_PORT_FILE = $portFile
        $env:CAPSULE_RUN_ID = [guid]::NewGuid().ToString('N')
        $child = [CapsuleBackground]::Start($node, ('"' + $server + '"'), $root, (Join-Path $logDir 'server'))
        $launchReported = $false
        $lastPollStarted = [DateTime]::UtcNow
        Write-WatcherLog "Started capsule sidecar pid=$($child.Id)"
      }
      if (!$launchReported -and $child -and !$child.HasExited) {
        $tail = Get-Content -LiteralPath (Join-Path $logDir 'server.err.log') -Tail 10 -ErrorAction SilentlyContinue
        $tracked.Process.Refresh()
        if ($tracked.Process.MainWindowHandle -ne [IntPtr]::Zero -and $tail -match ("composer mounted, toolbar geometry verified run=" + $env:CAPSULE_RUN_ID + '$') -and !$tracked.Process.HasExited -and !$child.HasExited) {
          Write-WatcherLog "Verified inline capsule in Codex pid=$($tracked.Process.Id)"
          if ($trial) {
            try {
              if (Test-Path -LiteralPath $activeFile) { [IO.File]::Replace($pendingFile,$activeFile,"$activeFile.bak") }
              else { [IO.File]::Move($pendingFile,$activeFile) }
              $trial = $null
              Write-WatcherLog "Committed runtime $version"
            } catch { Undo-CapsuleTrial; continue }
          }
          $launchReported = $true
          $restartBlockedUntil = [DateTime]::MinValue
        } elseif (!$trial -and $mountRetries -lt 2 -and ([DateTime]::UtcNow-$lastPollStarted).TotalSeconds -gt 60) {
          $mountRetries++
          Write-WatcherLog "Retry unverified capsule sidecar ($mountRetries/2)"
          Stop-CapsuleChild
        }
      }
    } else { Stop-CapsuleChild; $launchReported = $false }
    if (!$Once) {
      $status = if ($launchReported) { 'verified' } elseif ($portFile) { 'checking_composer' } elseif (Test-Path -LiteralPath $pauseFile) { 'paused' } elseif ($tracked -and $tracked.Kind -eq 'Debug' -and (Get-CapsuleAge $tracked) -lt 30000) { 'checking_composer' } elseif ($tracked) { 'restart_required' } else { 'waiting' }
      Save-CapsuleStatus $status
    }
    if ($Once) { Write-Output $state; break }
    $delay = if ($trial) { 250 } elseif ($tracked -and !$tracked.Process.HasExited) { [Math]::Max(1,$IntervalSeconds)*1000 } else { 300 }
    while ($delay -gt 0) {
      $step = [Math]::Min(250,$delay)
      if ($stopSignal.WaitOne($step)) { return }
      if ($tracked -and $tracked.Process.HasExited) { break }
      if (!$trial -and $portFile -and [IO.File]::Exists($pendingFile)) { break }
      $delay -= $step
    }
  } while ($true)
} finally {
  Stop-CapsuleChild
  if ($ownsMutex) { if (!$Once) { Save-CapsuleStatus 'stopped' }; $mutex.ReleaseMutex() }
  $stopSignal.Dispose()
  $mutex.Dispose()
}

