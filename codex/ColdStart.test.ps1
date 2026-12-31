$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\ColdStart.ps1"
$exe = 'C:\Program Files\WindowsApps\OpenAI.Codex_26.1_x64__2p2nqsd0c76g0\app\ChatGPT.exe'
$base = '"' + $exe + '" '
$test = 'C:\Example Profile\desktop'
$fixtures = @(
  @($base,'','Plain'),
  @(($base+'--remote-debugging-address=127.0.0.1 --remote-debugging-port=0'),'','Debug'),
  @(($base+'--remote-debugging-address=0.0.0.0 --remote-debugging-port=0'),'','Custom'),
  @(($base+'--remote-debugging-port=9222'),'','Custom'),
  @(($base+'--type=renderer'),'','Child'),
  @(($base+'--single-argument codex://threads/new'),'','Custom'),
  @(($base+'--open-skydive'),'','Custom'),
  @(($base+'--user-data-dir="'+$test+'"'),'','OtherProfile'),
  @(($base+'--user-data-dir="'+$test+'"'),$test,'Plain'),
  @(($base+'--user-data-dir="'+$test+'" --remote-debugging-port=0'),$test,'Debug'),
  @($base,$test,'OtherProfile'),
  @('C:\Other\ChatGPT.exe','','Unknown'),
  @('','','Unknown')
)
foreach ($fixture in $fixtures) {
  $actual=Get-CapsuleLaunchKind $fixture[0] $exe $fixture[1]
  if ($actual -ne $fixture[2]) { throw "Launch kind $actual instead of $($fixture[2])" }
}
$checks = @(
  @('Plain',1,700,$false,$true,$false,$false,'Restart'),
  @('Plain',1,100,$true,$true,$false,$false,'Existing'),
  @('Plain',1,5000,$false,$true,$false,$false,'Existing'),
  @('Plain',1,200,$false,$true,$true,$false,'Protected'),
  @('Plain',2,240,$false,$true,$false,$false,'Protected'),
  @('Plain',1,35,$false,$true,$false,$true,'Protected'),
  @('Plain',1,140,$false,$false,$false,$false,'Ignore'),
  @('Child',1,140,$false,$true,$false,$false,'Ignore'),
  @('Custom',1,200,$false,$true,$false,$false,'Ignore'),
  @('Debug',1,40000,$true,$true,$true,$false,'Attach')
)
foreach ($check in $checks) {
  $params = $check[0..6]
  $actual = Get-CapsuleLaunchDecision @params
  if ($actual -ne $check[7]) { throw "Decision $actual instead of $($check[7])" }
}
foreach ($age in @(3602,4080,4244,4908)) {
  if ((Get-CapsuleLaunchDecision Plain 1 $age $false $true $false $false 9000) -ne 'Restart') { throw 'Slow discovery missed' }
  if ((Get-CapsuleLaunchDecision Plain 1 $age $false $true $false $false 500) -ne 'Existing') { throw 'User input ignored' }
}
if ((Get-CapsuleLaunchDecision Plain 1 9000 $false $true $false $false 10000) -ne 'Existing') { throw 'Old process' }
Add-Type -Path "$PSScriptRoot\ColdStart.cs"
if ([CodexCapsule.ColdStart]::IdleMilliseconds() -lt 0) { throw 'Idle clock unavailable' }
foreach($file in (Get-ChildItem -LiteralPath (Split-Path -Parent $PSScriptRoot) -Filter '*.ps1')) {
  $parseErrors=$null
  $null=[System.Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$null,[ref]$parseErrors)
  if ($parseErrors) { throw ($parseErrors | Out-String) }
}
Write-Output "PASS $($fixtures.Count) command lines, $($checks.Count) lifecycle decisions, Restart Manager binding and installer syntax."
# Run the real logon entry against an isolated watcher script.
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('Capsule test ' + [Guid]::NewGuid())
$app = Join-Path $testRoot 'app'
New-Item -ItemType Directory -Path $app -Force | Out-Null
try {
  . "$PSScriptRoot\Setup.ps1"
  $cfg=Read-CapsuleResponse "$PSScriptRoot\..\install.response.json"
  $configFile=Join-Path $testRoot 'invalid.json'
  foreach ($bad in @('[]','{}','{"schemaVersion":1,"language":"auto","verifySeconds":61}','{"schemaVersion":1,"language":"auto","verifySeconds":"5"}','{"schemaVersion":1,"language":"de","verifySeconds":0}','{"schemaVersion":1,"language":"en","verifySeconds":0,"unknown":1}')) {
    Set-Content -LiteralPath $configFile -Value $bad -Encoding ASCII
    $failed=$false
    try { Read-CapsuleResponse $configFile | Out-Null } catch { $failed=$true }
    if (!$failed) { throw "Accepted invalid response $bad" }
  }
  $raw = powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PSScriptRoot\..\Install-CodexCapsule.ps1" -InstallRoot $testRoot -CheckOnly -Json -Language en
  if ($LASTEXITCODE -ne 1 -or ($raw | ConvertFrom-Json).error -notmatch 'Missing package file') { throw "Incomplete package was not rejected: $raw" }
  $msg=Get-CapsuleMessages 'en'
  & {
    function Get-ScheduledTask { [pscustomobject]@{TaskName='CodexCapsuleWatcher';Actions=@([pscustomobject]@{Execute='other.exe'})} }
    try { Get-CapsuleTask $testRoot | Out-Null } catch { if ($_.Exception.Message -eq $msg.conflict) { return }; throw }
    throw 'Unrelated task was accepted'
  }
  Write-Output 'PASS response file validation, incomplete package and task collision.'
  $exePath = Join-Path $app 'CapsuleBackground.exe'
  Add-Type -Path "$PSScriptRoot\Background.cs" -OutputType WindowsApplication -OutputAssembly $exePath
  @'
param([switch]$AutoEmbed)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class CheckWindow { [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); }'
if (!$AutoEmbed -or [CheckWindow]::GetConsoleWindow() -ne [IntPtr]::Zero) { exit 2 }
Write-Output 'watcher started without a window'
exit 17
'@ | Set-Content -LiteralPath (Join-Path $app 'CodexCapsuleWatcher.ps1') -Encoding ASCII
  $probe = Start-Process -FilePath $exePath -PassThru -WindowStyle Hidden
  if (!$probe.WaitForExit(15000) -or $probe.ExitCode -ne 17) { throw "Background host failed: $($probe.ExitCode)" }
  if (!(Select-String -LiteralPath "$testRoot\startup.out.log" -SimpleMatch 'watcher started without a window')) { throw 'Missing watcher output' }
  Write-Output 'PASS windowless login host, watcher arguments, output and exit status.'
} finally {
  Remove-Item -LiteralPath $testRoot -Recurse -Force
}
