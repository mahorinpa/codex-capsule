# Runtime slots are direct children of this installation. Never use paths from a release.
$activeFile = Join-Path $root 'runtime.active'
$pendingFile = Join-Path $root 'runtime.pending'
$trial = $null
$slotPattern = '^runtime-[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
function Resolve-CapsuleSlot($ticket) {
  if ($ticket.slot -cnotmatch $slotPattern -or $ticket.version -notmatch '^\d{1,6}\.\d{1,6}\.\d{1,6}$') { throw 'Invalid slot' }
  $folder = Join-Path $root $ticket.slot
  if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked runtime' }
  $manifest = Get-Content -LiteralPath (Join-Path $folder 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.name -ne 'codex-capsule' -or $manifest.version -ne $ticket.version -or
      !(Test-Path -LiteralPath (Join-Path $folder 'codex\codex_server.mjs') -PathType Leaf)) { throw 'Invalid runtime' }
  return $folder
}
function Set-CapsuleRuntime([string]$folder) {
  $script:runtime = $folder
  $script:server = Join-Path $folder 'codex\codex_server.mjs'
  $script:version = (Get-Content -LiteralPath (Join-Path $folder 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
  $script:launchReported = $false
  $script:lastPollStarted = [DateTime]::MinValue
  $script:lastSignature = ''
}
function Undo-CapsuleTrial {
  Stop-CapsuleChild
  Set-CapsuleRuntime $script:previousRuntime
  $target = $script:trial.version
  $script:trial = $null
  Remove-Item -LiteralPath $pendingFile -Force -ErrorAction SilentlyContinue
  @{target=$target;status='failed';phase='runtime'} | ConvertTo-Json |
    Set-Content -LiteralPath (Join-Path $logDir 'update-result.json') -Encoding UTF8 -ErrorAction SilentlyContinue
  Write-WatcherLog "Rolled back runtime to $version"
}
function Update-CapsuleRuntime {
  if ($script:trial) {
    if (!$portFile -or [datetime]::UtcNow -gt $script:trialDeadline -or ($child -and $child.HasExited)) {
      Undo-CapsuleTrial
    }
    return
  }
  if (!$portFile -or !(Test-Path -LiteralPath $pendingFile)) { return }
  try {
    $ticket = Get-Content -LiteralPath $pendingFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $next = Resolve-CapsuleSlot $ticket
    if ([version]$ticket.version -le [version]$version) { throw 'Not an upgrade' }
  } catch {
    Remove-Item -LiteralPath $pendingFile -Force -ErrorAction SilentlyContinue
    Write-WatcherLog 'Rejected invalid runtime candidate'
    return
  }
  $script:previousRuntime = $runtime
  $script:trial = $ticket
  $script:trialDeadline = [datetime]::UtcNow.AddSeconds(24)
  Stop-CapsuleChild
  Set-CapsuleRuntime $next
  Write-WatcherLog "Testing runtime $version mode=$($ticket.mode) changed=$($ticket.count)"
}
