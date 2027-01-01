$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\ColdStart.ps1"
$exe = 'C:\Program Files\WindowsApps\OpenAI.Codex_26.1_x64__2p2nqsd0c76g0\app\ChatGPT.exe'
$base = '"' + $exe + '" '
$test = 'C:\Example Profile\desktop'
$aliasRoot=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Microsoft\WindowsApps'
$familyAlias=Join-Path $aliasRoot 'OpenAI.Codex_2p2nqsd0c76g0\chatgpt-desktop.exe'
$fixtures = @(
  @(('"'+$familyAlias+'" --user-data-dir="'+$test+'"'),$test,'Plain'),
  @(('"'+$familyAlias+'" --user-data-dir="'+$test+'" --remote-debugging-port=0'),$test,'Debug'),
  @(('"'+$familyAlias+'" --user-data-dir="'+$test+'" --remote-debugging-port=0'),'','OtherProfile'),
  @(('"'+$aliasRoot+'\chatgpt-desktop.exe"'),'','Plain'),
  @(('"'+$aliasRoot+'\openai-skydive-taskbar.exe"'),'','Unknown'),
  @('"C:\unrelated\chatgpt-desktop.exe"','','Unknown'),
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
  @(($base+'--open-skydive --remote-debugging-port=0'),'','Custom'),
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
& {
  $family = 'OpenAI.Codex_2p2nqsd0c76g0'
  $version = 'v1'
  $entries = @(
    [pscustomobject]@{Id='Skydive';Executable='app/ChatGPT.exe'},
    [pscustomobject]@{Id='App';Executable='app/ChatGPT.exe'}
  )
  function Get-AppxPackage { [pscustomobject]@{PackageFamilyName=$family;PackageFullName=$version;InstallLocation="C:\$version";Status='Ok'} }
  function Get-AppxPackageManifest { [pscustomobject]@{Package=@{Applications=@{Application=$entries}}} }
  function Test-Path { $true }
  $t = Resolve-CapsuleTarget
  if ($t.AppId -cne "$family!App" -or $t.Package -ne 'v1') { throw 'Wrong package entry' }
  if ($t.AliasPath) { throw 'Invented missing alias' }
  $previousHome=$env:CODEX_HOME
  $previousProfile=$env:CODEX_SWITCHER_CAPSULE_PROFILE
  try {
    $env:CODEX_SWITCHER_CAPSULE_PROFILE='C:\Example Profile'
    $env:CODEX_HOME='C:\Example Profile\codex'
    $failed=$false
    try { New-CapsuleManager $t $test | Out-Null } catch { $failed=$_.Exception.Message -like 'Package execution alias*' }
    if (!$failed) { throw 'Isolated session could use default home' }
    $env:CODEX_HOME='C:\Different\codex'
    $failed=$false
    try { New-CapsuleManager $t $test | Out-Null } catch { $failed=$_.Exception.Message -like 'Mismatched*' }
    if (!$failed) { throw 'Inconsistent profile accepted' }
  } finally {
    $env:CODEX_HOME=$previousHome
    $env:CODEX_SWITCHER_CAPSULE_PROFILE=$previousProfile
  }
  $entries[1] | Add-Member NoteProperty Extensions @{Extension=@{AppExecutionAlias=@{ExecutionAlias=@{Alias='chatgpt-desktop.exe'}}}}
  if ((Resolve-CapsuleTarget).AliasPath -ne $familyAlias) { throw 'Wrong execution alias' }
  $version = 'v2'
  if ((Resolve-CapsuleTarget).Executable -ne 'C:\v2\app\ChatGPT.exe') { throw 'Stale registration' }
  foreach ($case in @(
    @('v1',$t.AppId,'Ready'),@('v2',$t.AppId,'WrongPackage'),@('v1',"$family!Skydive",'WrongApplication'),
    @('Exited',$t.AppId,'Exited'),@('NoPackage(15700)','QueryError(15703)','NoPackage'),@('v1','QueryError(5)','QueryFailed')
  )) {
    if ((Resolve-CapsuleIdentity $case[0] $case[1] $t).State -ne $case[2]) { throw "Identity $($case[2])" }
  }
  $manager = [pscustomobject]@{Calls=0;LastArgs='';FailAll=$false}
  $manager | Add-Member ScriptMethod Activate {
    param($name,$options)
    $this.Calls++
    $this.LastArgs=$options
    if ($this.Calls -eq 1 -or $this.FailAll) { throw 'Simulated failure' }
    return 543
  }
  function Get-CapsuleRoots { if ($existingRoot) { $existingRoot } }
  $existingRoot=$null
  $result=Start-CapsuleRegistered $manager $t $test
  if ($result -notlike '*recovery=RegisteredPlain*' -or $manager.LastArgs -ne ('--user-data-dir="'+$test+'"') -or $manager.Calls -ne 2) { throw "Invalid recovery $result" }
  $manager.Calls=0
  $manager.FailAll=$true
  if ((Start-CapsuleRegistered $manager $t $test) -notlike '*recovery=Failed*' -or $manager.Calls -ne 2) { throw 'Unbounded retries' }
  $manager.Calls=0
  $existingRoot=[pscustomobject]@{Kind='Plain'}
  if ((Start-CapsuleRegistered $manager $t $test) -notlike '*existing=1*' -or $manager.Calls -ne 1) { throw 'Existing instance reopened' }
  # Simulate repeated registered launches with short-lived activation PIDs.
  # This exercises PID matching only, without any real account operation.
  $manager.FailAll=$false
  $manager.Calls=2
  function Get-CapsuleIdentity { [pscustomobject]@{State='Ready';Package=$t.Package;AppId=$t.AppId} }
  foreach ($mainPid in @(8101,8102,8103)) {
    $existingRoot=[pscustomobject]@{Kind='Debug';Born=[datetime]::UtcNow;Process=@{Id=$mainPid;HasExited=$false}}
    $result=Start-CapsuleRegistered $manager $t $test
    if ($result -notlike "Registered requestedPid=543 pid=$mainPid *") { throw "Forwarder mistaken for main process: $result" }
    if ($manager.LastArgs -ne ('--remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --user-data-dir="'+$test+'"')) { throw 'Launch arguments changed' }
  }
  $entries=@($entries[0])
  $rejected=$false
  try { Resolve-CapsuleTarget | Out-Null } catch { $rejected=$true }
  if (!$rejected) { throw 'Skydive was accepted as the main app' }
  Write-Output 'PASS package registration, upgrade, process identity, existing instance and bounded recovery.'
}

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
