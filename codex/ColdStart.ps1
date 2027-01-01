# Cold launches only. These functions are shared by the watcher and its tests.
function Get-CapsuleLaunchKind {
  param([string]$Line, [string]$Executable, [string]$Desktop)
  if (!$Line -or !$Executable) { return 'Unknown' }
  # CIM still reports the real package binary in ExecutablePath (checked by Get-CapsuleRoots).
  $prefix = [regex]::Escape($Executable)
  if ($Line -match 'chatgpt-desktop\.exe') {
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $aliasRoot = Join-Path $local 'Microsoft\WindowsApps'
    $prefix = '(?:'+$prefix+'|'+[regex]::Escape($aliasRoot)+'\\(?:OpenAI\.Codex_2p2nqsd0c76g0\\)?chatgpt-desktop\.exe)'
  }
  if ($Line -notmatch ('^\s*(?:"'+$prefix+'"|'+$prefix+')(?=\s|$)(.*)$')) { return 'Unknown' }
  $argsText = $Matches[1].Trim()
  if ($argsText -match '(?:^|\s)"?--type(?:=|\s)') { return 'Child' }
  if ($Desktop) {
    $escaped = [regex]::Escape($Desktop)
    $pattern = '(?:^|\s)(?:"--user-data-dir='+$escaped+'"|--user-data-dir=(?:"'+$escaped+'"|'+$escaped+'))(?=\s|$)'
    if ($argsText -notmatch $pattern) { return 'OtherProfile' }
    $argsText = ($argsText -replace $pattern,' ').Trim()
  } elseif ($argsText -match '(?:^|\s)"?--user-data-dir(?:=|\s)') { return 'OtherProfile' }
  if ($argsText -match '--open-skydive') { return 'Custom' }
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

function Resolve-CapsuleTarget {
  $packages = @(Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop |
    Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0')
  if ($packages.Count -ne 1 -or $packages[0].Status -ne 'Ok') { throw 'Package unavailable' }
  $pkg = $packages[0]
  $manifest = $pkg | Get-AppxPackageManifest -ErrorAction Stop
  $main = @($manifest.Package.Applications.Application | Where-Object {
    $_.Id -ceq 'App' -and $_.Executable.Replace('/','\') -eq 'app\ChatGPT.exe'
  })
  if ($main.Count -ne 1) { throw 'Invalid main application registration' }
  $path = Join-Path $pkg.InstallLocation 'app\ChatGPT.exe'
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Missing registered executable' }
  $aliases = @($main[0].Extensions.Extension.AppExecutionAlias.ExecutionAlias | ForEach-Object { $_.Alias })
  $aliasPath = if ($aliases -contains 'chatgpt-desktop.exe') {
    Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) ('Microsoft\WindowsApps\'+$pkg.PackageFamilyName+'\chatgpt-desktop.exe')
  }
  [pscustomobject]@{ Executable=$path; AliasPath=$aliasPath; Package=$pkg.PackageFullName; AppId=$pkg.PackageFamilyName+'!'+$main[0].Id }
}

# COM activation does not inherit a process-local CODEX_HOME. A profile must
# use the package-scoped execution alias, including during plain recovery.
function New-CapsuleManager($Target,[string]$Desktop) {
  if (!$Desktop -and (!$env:CODEX_HOME -or $env:CODEX_HOME -eq (Join-Path $env:USERPROFILE '.codex'))) {
    return New-Object CodexCapsule.PackageLaunch -ErrorAction Stop
  }
  if ($Desktop -and (!$env:CODEX_SWITCHER_CAPSULE_PROFILE -or
      $Desktop -ne (Join-Path $env:CODEX_SWITCHER_CAPSULE_PROFILE 'desktop') -or
      $env:CODEX_HOME -ne (Join-Path $env:CODEX_SWITCHER_CAPSULE_PROFILE 'codex'))) { throw 'Mismatched Capsule profile' }
  if (!$Target.AliasPath -or !((Get-Item -LiteralPath $Target.AliasPath -ErrorAction Stop).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Package execution alias unavailable. Refusing to switch CODEX_HOME.'
  }
  return New-Object CodexCapsule.PackageLaunch -ArgumentList $Target.AliasPath -ErrorAction Stop
}

function Get-CapsuleIdentity($Process,$Target) {
  $package = [CodexCapsule.PackageLaunch]::Identity($Process,$false)
  $app = [CodexCapsule.PackageLaunch]::Identity($Process,$true)
  return Resolve-CapsuleIdentity $package $app $Target
}

function Resolve-CapsuleIdentity($package,$app,$Target) {
  $state = if ($package -eq 'Exited' -or $app -eq 'Exited') { 'Exited' }
    elseif ($package -eq 'NoPackage(15700)') { 'NoPackage' }
    elseif ($package -like 'QueryError*' -or $app -like 'QueryError*') { 'QueryFailed' }
    elseif ($package -ne $Target.Package) { 'WrongPackage' }
    elseif ($app -cne $Target.AppId) { 'WrongApplication' }
    else { 'Ready' }
  [pscustomobject]@{ State=$state; Package=$package; AppId=$app }
}

function Get-CapsuleArguments([string]$Desktop,[switch]$Plain) {
  if (!$Plain) { '--remote-debugging-address=127.0.0.1'; '--remote-debugging-port=0' }
  if ($Desktop) {
    if ($Desktop.Contains('"')) { throw 'Invalid desktop path' }
    '--user-data-dir="' + $Desktop + '"'
  }
}

function Start-CapsuleRegistered($Manager,$Target,[string]$Desktop) {
  $arguments = (Get-CapsuleArguments $Desktop) -join ' '
  try {
    $activated = $Manager.Activate($Target.AppId,$arguments)
  } catch {
    $code = $_.Exception.GetBaseException().HResult
    # An activation error may still have started the application. Never close it.
    try {
      $current = Resolve-CapsuleTarget
      if (@(Get-CapsuleRoots $current.Executable $Desktop).Count) { return "ActivationFailed hr=$code existing=1" }
      $plain = (Get-CapsuleArguments $Desktop -Plain) -join ' '
      $fallback = $Manager.Activate($current.AppId,$plain)
      return "ActivationFailed hr=$code recovery=RegisteredPlain requestedPid=$fallback"
    } catch { return "ActivationFailed hr=$code recovery=Failed hr2=$($_.Exception.GetBaseException().HResult)" }
  }
  # The PID returned by Windows can be a temporary single-instance forwarder.
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $previous = ''
  $detail = 'NoMatchingRoot'
  do {
    Start-Sleep -Milliseconds 250
    $roots = @(Get-CapsuleRoots $Target.Executable $Desktop)
    if ($roots.Count -gt 1) { return "Ambiguous requestedPid=$activated" }
    if (!$roots.Count) {
      $previous = ''
      if (!(Get-Process -Id $activated -ErrorAction SilentlyContinue)) { $detail = 'Exited' }
      continue
    }
    $root = $roots[0]
    $id = Get-CapsuleIdentity $root.Process $Target
    $key = "$($root.Process.Id)/$($root.Born.Ticks)"
    $detail = "pid=$($root.Process.Id) kind=$($root.Kind) identity=$($id.State) package=$($id.Package) app=$($id.AppId)"
    if ($root.Kind -eq 'Debug' -and $id.State -eq 'Ready' -and $key -eq $previous -and !$root.Process.HasExited) {
      return "Registered requestedPid=$activated $detail"
    }
    $previous = $key
  } while ($timer.ElapsedMilliseconds -lt 8000)
  return "Unverified requestedPid=$activated $detail"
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
  try {
    $target = Resolve-CapsuleTarget
    if ($target.Executable -ne $Executable) { return 'Protected stage=PackageChanged' }
    $old = Get-CapsuleIdentity $p $target
    if ($old.State -notin @('Ready','NoPackage')) { return "Protected stage=Identity reason=$($old.State)" }
    $null = Get-CapsuleArguments $Desktop
    $manager = New-CapsuleManager $target $Desktop
  } catch { return "Protected stage=Preflight hr=$($_.Exception.GetBaseException().HResult)" }
  try {
    $firstWindow.Restart()
    $roots = @(Get-CapsuleRoots $Executable $Desktop)
    $p.Refresh()
    if ($roots.Count -ne 1 -or $roots[0].Kind -ne 'Plain' -or
        $roots[0].Process.Id -ne $p.Id -or $roots[0].Born -ne $Instance.Born -or
        $firstWindow.ElapsedMilliseconds -gt 1400 -or $p.HasExited -or $p.MainWindowHandle -ne $windowHandle -or
        (Test-Path -LiteralPath $PauseFile) -or !(Test-Path -LiteralPath $Executable -PathType Leaf)) { return 'Protected' }
    $age = Get-CapsuleAge $Instance
    if (($initialAge -gt 3500 -or $age -gt 3500) -and
        [CodexCapsule.ColdStart]::IdleMilliseconds() -lt $age) { return 'Protected' }
    $status = [CodexCapsule.ColdStart]::RequestExit($p)
    if ($status -ne 0) { return "Declined code=$status" }
    if (!$p.WaitForExit(1800)) { return "Declined code=$status" }
    return Start-CapsuleRegistered $manager $target $Desktop
  } finally { $manager.Dispose() }
}
