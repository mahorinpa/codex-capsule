param([ValidateRange(0,300)][int]$WaitSeconds=0)
$ErrorActionPreference='Stop'
$dir = Join-Path $env:LOCALAPPDATA 'CodexCapsule'
if ($env:CODEX_SWITCHER_CAPSULE_PROFILE) { $dir = Join-Path $env:CODEX_SWITCHER_CAPSULE_PROFILE 'capsule' }
function Test-Identity($IdValue,$Ticks) {
  if (!$IdValue -or !$Ticks) { return $false }
  $proc = Get-Process -Id $IdValue -ErrorAction SilentlyContinue
  return ($proc -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -eq $Ticks)
}
$timer=[Diagnostics.Stopwatch]::StartNew()
do {
  $status = 'missing'
  $s = $null
  try {
    $s = Get-Content (Join-Path $dir 'status.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $age = ([datetime]::UtcNow-([datetimeoffset]$s.updatedUtc).UtcDateTime).TotalSeconds
    if ($age -gt 45 -or $age -lt -5 -or !(Test-Identity $s.watcherPid $s.watcherStart)) { $status = 'stale' }
    elseif ($s.state -eq 'verified' -and (!$s.verified -or !(Test-Identity $s.desktopPid $s.desktopStart) -or !(Test-Identity $s.sidecarPid $s.sidecarStart))) { $status='stale' }
    else { $status = $s.state }
  } catch { $status='unavailable' }
  if ($status -eq 'verified' -or $timer.Elapsed.TotalSeconds -ge $WaitSeconds) { break }
  Start-Sleep -Milliseconds 500
} while ($true)
[ordered]@{version=$s.version;state=$status;verified=($status -eq 'verified')
  packageVerified=($status -notin @("missing","stale","unavailable","stopped") -and $s.packageVerified -eq $true)
  packageState=$s.packageState;updatedUtc=$s.updatedUtc} | ConvertTo-Json -Compress
if ($status -ne 'verified') { exit 2 }
