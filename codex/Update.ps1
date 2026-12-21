param([Parameter(Mandatory)][ValidatePattern('^\d{1,6}\.\d{1,6}\.\d{1,6}$')][string]$TargetVersion)
$ErrorActionPreference='Stop'
$work=(Get-Location).Path
if ((Split-Path $work -Parent) -ne [IO.Path]::GetTempPath().TrimEnd('\') -or
    (Split-Path $work -Leaf) -notmatch '^codex-capsule-[a-zA-Z0-9]{6}$') { exit 3 }
$dir=Join-Path $env:LOCALAPPDATA 'CodexCapsule'
$receipt=Join-Path $dir 'update-result.json'
$code=3
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip=[IO.Compression.ZipFile]::OpenRead((Join-Path $work 'package.zip'))
  $dest=Join-Path $work 'release'
  try {
    $seen=@{}
    $bytes=0L
    foreach($entry in $zip.Entries) {
      $name=$entry.FullName
      $bytes+=$entry.Length
      if ($bytes -gt 134217728 -or $seen.Count -ge 1024 -or $seen.ContainsKey($name) -or
          $name -notmatch '^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)*$' -or
          $name -match '(^|/)(con|prn|aux|nul|com\d|lpt\d)(\.|/|$)|\.(\/|$)' -or
          (($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000) { throw 'Unsafe archive' }
      $seen[$name]=$true
    }
    [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip,$dest)
  } finally { $zip.Dispose() }
  $info=Get-Content (Join-Path $dest 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($info.name -cne 'codex-capsule' -or $info.version -cne $TargetVersion) { throw 'Unexpected package' }
  $installer=Join-Path $dest 'Install-CodexCapsule.ps1'
  $existing=Join-Path $dir 'app\install.response.json'
  if (Test-Path -LiteralPath $existing -PathType Leaf) {
    Copy-Item -LiteralPath $existing -Destination (Join-Path $dest 'install.response.json') -Force
  }
  $shell=Join-Path $PSHOME 'powershell.exe'
  $code=1
  foreach($phase in 'check','install') {
    $params=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$installer,'-ResponseFile',(Join-Path $dest 'install.response.json'),'-Json')
    if ($phase -eq 'check') { $params+='-CheckOnly' }
    # Decode the installer's UTF-8 JSON independently of the console code page.
    $pi=New-Object Diagnostics.ProcessStartInfo
    $pi.FileName=$shell
    $pi.Arguments=($params | ForEach-Object { '"' + $_ + '"' }) -join ' '
    $pi.UseShellExecute=$false
    $pi.CreateNoWindow=$true
    $pi.RedirectStandardOutput=$true
    $pi.StandardOutputEncoding=[Text.Encoding]::UTF8
    $child=[Diagnostics.Process]::Start($pi)
    try {
      $out=$child.StandardOutput.ReadToEnd()
      $child.WaitForExit()
      if ($child.ExitCode -ne 0) { throw 'Installer failed' }
    } finally { $child.Dispose() }
    $r=$out.Trim() | ConvertFrom-Json
    if (!$r.ok -or $r.version -ne $TargetVersion -or ($phase -eq 'install' -and !$r.installed)) { throw 'Invalid installer response' }
  }
  $code=0
} catch {
  if ($code -eq 1) {
    @{target=$TargetVersion;status='failed';phase=$phase;errorType=$_.Exception.GetType().Name} | ConvertTo-Json | Set-Content -LiteralPath $receipt -Encoding UTF8
  }
} finally {
  Set-Location -LiteralPath $env:TEMP
  [Environment]::CurrentDirectory=$env:TEMP
  if ([IO.Path]::GetFullPath($work) -eq $work -and (Split-Path $work -Parent) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
      (Split-Path $work -Leaf) -match '^codex-capsule-[a-zA-Z0-9]{6}$' -and !(Get-Item $work).LinkType) {
    Remove-Item -LiteralPath (Join-Path $work 'package.zip') -Force -ErrorAction SilentlyContinue
    if ($dest -and (Test-Path $dest) -and !(Get-Item $dest).LinkType) {
      Remove-Item -LiteralPath $dest -Recurse -Force -ErrorAction SilentlyContinue
    }
    try { [IO.Directory]::Delete($work) } catch {}
  }
}
exit $code
