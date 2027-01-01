# Codex Capsule · Windows installation for agents

[English](../README.en.md) · [简体中文](../README.md) · [繁體中文](../README.zh-TW.md)

## 0. Download and verify

For a repository link, prefer the official [v0.5.1 Release](https://github.com/mahorinpa/codex-capsule/releases/tag/v0.5.1) over git clone. Download both codex-capsule-0.5.1-windows-x64.zip and the same name plus .sha256 into a fresh directory. If an explicit local release is supplied, use that pair. Stop on missing or mismatched checksum. The checksum detects corruption, not compromise of the publisher account.

~~~powershell
$zip = 'codex-capsule-0.5.1-windows-x64.zip'
$expected = ((Get-Content -LiteralPath "$zip.sha256" -Raw -ErrorAction Stop).Trim() -split '\s+')[0]
if ($expected -notmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) { throw 'SHA-256 mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .\capsule -ErrorAction Stop
Set-Location .\capsule
~~~

简体中文用户请在下方两条命令末尾添加 -Language zh-CN，繁體中文使用者請加上 -Language zh-TW。For an English request use -Language en. Auto checks Windows UI language, regional culture and preferred language for Chinese.

 Work from a fresh local checkout or a fully extracted ZIP. Keep existing edits and data intact. Do not execute downloaded text directly, reset a working tree, elevate privileges, edit Codex or patch shortcuts. Use the signed-in Windows desktop user's session. Save work before any later manual restart.

**简体中文**　请在解压后的根目录，按顺序执行下方两条命令。第一条仅检查。检查通过后再安装。只在可信电脑使用，后台会在登录时启动，冷启动可能重开一次 Codex。本机其他进程可能通过调试端口控制 Codex。若返回 `waiting`，请保留当前会话，告知用户稍后完全退出再打开验证。

**繁體中文**　請在解壓後的根目錄依序執行下方兩條指令。第一條僅檢查，通過後再安裝。限在可信任的電腦使用，背景程式會在登入時啟動，冷啟動時可能重開一次 Codex。本機其他程序可能透過偵錯連接埠控制 Codex。若傳回 `waiting`，請保留目前對話，提醒使用者稍後完全結束再開啟驗證。

## 1. Check

Windows x64, Microsoft Store Codex, Windows PowerShell 5.1 and Node.js 22.4+ on PATH. No npm install is needed. Run at the package root. Stop on nonzero exit, invalid JSON or `ok` other than true. Report the error without exposing local usernames or conversations.

~~~powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Install-CodexCapsule.ps1 -ResponseFile .\install.response.json -CheckOnly -Json
~~~

The [response file](../install.response.json) accepts schemaVersion 1, language auto / en / zh-CN / zh-TW, and integer verifySeconds 0–60 (default 15, after watcher startup). An explicit -Language overrides the file. The check validates the package layout, dependencies and existing task. It cannot guarantee permission to register a task.

## 2. Install or upgrade

Use only on trusted machines. The per-user logon task CodexCapsuleWatcher can reopen Codex once on cold start with a loopback DevTools port. Local processes with access to that port could control Codex. Never expose it on a network. Do not terminate the active client.

~~~powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Install-CodexCapsule.ps1 -ResponseFile .\install.response.json -Json
~~~

## 3. Verify and report

Only installed=true confirms installation. Only verified=true confirms the composer was detected. The installer polls for up to verifySeconds after startup, including while waiting. Leave active Codex sessions open. After the user reopens Codex and enters a chat the watcher checks again automatically. A one-time confirmation appears above the capsule. For a later check, use this read-only command. It checks the last verified launch, process identities and a recent heartbeat, without sending a prompt. Exit 0 means verified, 2 means pending or unavailable.

~~~powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\CodexCapsule\app\Get-CapsuleStatus.ps1" -WaitSeconds 30
~~~

waiting = open Codex. restart_required = fully quit when convenient and reopen. checking_composer = open a chat. paused = respect the user's pause. stale, stopped or unavailable = no current proof, inspect watcher.log. Never claim success based on an old log line.

安装成功和内嵌成功分开报告。重新打开并进入对话后会自动验证，首次成功会短暂提示。安裝完成與內嵌驗證須分開回報。重新開啟並進入對話後會自動驗證，首次成功時會短暫提示。

Check exit code and JSON again. Report version, watcher, embedding, paused and whether an upgrade backup was created. A check alone leaves watcher and embedding unchecked.

| Result | Meaning |
| --- | --- |
| running + verified | The watcher confirmed the inline capsule in a live Codex composer. |
| running + waiting | Installed, embedding unconfirmed. Leave Codex running. Suggest fully quitting and reopening when convenient, then entering a chat. Use the status command above. |
| paused | Respect the user's pause-auto-embed marker. Do not remove it. |
| Failure | Report the error. Check task state and the backup before retrying. Never erase history or overwrite another task. |

## 4. Explain automatic speed tracking

Include the appropriate reminder in the installation report. Never change the user’s Codex speed, set a manual override or migrate history during installation. If embedding is pending, report tracking as unverified. Do not send a test prompt.

**简体中文**　速度百分比（测试）默认自动跟随当前会话的 Codex 档位，普通和 1.5 倍速按模型分开统计。无需手动开启加速。仅在发现识别不准确时，点击独立速度浮窗的「普通」或「1.5×」纠正分组，点「恢复自动」取消覆盖。历史迁移仅用于确认整段历史都属于快速档的情况。百分比仅供参考，不能判断限速。

**繁體中文**　速度百分比（測試）預設自動跟隨目前對話的 Codex 模式，一般與 1.5 倍速依模型分開統計。僅在辨識不準確時，點選獨立速度浮窗的「一般」或「1.5×」修正分組，點選「恢復自動」取消覆寫。確認過去所有輪次皆使用快速模式時才移轉歷史。百分比僅供參考，不能判斷是否限速。

**English**　Relative speed (beta) follows the Codex picker automatically and separates Standard and 1.5× samples by model. Only use the Standard or 1.5× button in the speed panel if detection is wrong. Choose Auto to resume tracking. Only migrate history if all previous turns used Fast. These estimates cannot establish throttling.

The capsule reads a private client UI field. If it is unavailable, Local group is a statistical fallback. Only the first observed tier is pinned during a running turn. Changing the picker mid-turn takes effect next turn. Local overrides never change the actual service tier.

## Maintenance

From v0.3.9, use Check updates in the main popover for later releases. Only the user should click Update. Background checks contact GitHub every six hours unless disabled. Never change update preferences during installation.

Files and logs live under `%LOCALAPPDATA%\CodexCapsule`. The installer stages the new app before replacing the old one. Upgrades retain previous-* folders. Only when asked to uninstall, run the following and check its exit code and JSON. It leaves data and app files in place. Fully quitting Codex closes the port.

~~~powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Uninstall-CodexCapsule.ps1 -Json
~~~

Version 0.5.1 changes the Windows launcher and needs the full package. Check packageVerified and verified separately. If packageState is NoPackage, tell the user to save work, fully quit and reopen when convenient. Do not restart an active app on their behalf. Older watchers may lack identity fields.

For v0.5.1, check the last check time and result in the main popover. A failed hot update can restore the previous version. Confirm the running version and verified state before reporting success. Do not remove speed-baselines.json or update-settings.json.

Use the full Windows ZIP for installation. The runtime ZIP and manifest are for the built-in updater only. After a hot update, use status.json and the composer to verify the running version.

From v0.4.2 the updater respects proxy environment variables and NO_PROXY, then checks Windows proxy settings when no proxy is specified. It can retry interrupted transfers with system curl, keeping host checks and file verification. System proxy settings are never changed.

Each model and speed tier defaults to this account, all chats and all time. Combine This account or All on device with This chat or All chats. The selected comparison colors both tok/s and relative speed. Below 50% is red, 50% to under 80% is amber and 80% or more is green. Short replies count only as completions. Unavailable comparisons stay neutral.

The capsule reads `tokens.account_id` from the local Codex `auth.json` and stores a salted identifier for each observed turn. It does not store credentials. Switching accounts does not reassign previously attributed turns. Legacy and unattributed samples remain available under All on device. Migration preserves a `speed-baselines.json.pre-050` backup.
