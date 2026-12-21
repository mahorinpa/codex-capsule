# Codex Capsule · Windows installation for agents

[English](../README.en.md) · [简体中文](../README.md) · [繁體中文](../README.zh-TW.md)

Use the repository or archive supplied by the user. Work from a fresh local checkout or a fully extracted ZIP. Keep existing edits and data intact. Do not execute downloaded text directly, reset a working tree, elevate privileges, edit Codex or patch shortcuts. Use the signed-in Windows desktop user's session. Save work before any later manual restart.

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

Check exit code and JSON again. Report version, watcher, embedding, paused and whether an upgrade backup was created. A check alone leaves watcher and embedding unchecked.

| Result | Meaning |
| --- | --- |
| running + verified | The watcher confirmed the inline capsule in a live Codex composer. |
| running + waiting | Installed, embedding unconfirmed. Leave Codex running. Suggest fully quitting and reopening when convenient, then entering a chat. Look for a new Verified inline capsule entry in watcher.log. |
| paused | Respect the user's pause-auto-embed marker. Do not remove it. |
| Failure | Report the error. Check task state and the backup before retrying. Never erase history or overwrite another task. |

## 4. Explain automatic speed tracking

Include the appropriate reminder in the installation report. Never change the user’s Codex speed, set a manual override or migrate history during installation. If embedding is pending, report tracking as unverified. Do not send a test prompt.

**简体中文**　速度百分比（测试）默认自动跟随当前会话的 Codex 档位，普通和 1.5 倍速按模型分开统计。无需手动开启加速。仅在发现识别不准确时，点击独立速度浮窗的「普通」或「1.5×」纠正分组，点「恢复自动」取消覆盖。历史迁移仅用于确认整段历史都属于快速档的情况。百分比仅供参考，不能判断限速。

**繁體中文**　速度百分比（測試）預設自動跟隨目前對話的 Codex 模式，一般與 1.5 倍速依模型分開統計。僅在辨識不準確時，點選獨立速度浮窗的「一般」或「1.5×」修正分組，點選「恢復自動」取消覆寫。確認過去所有輪次皆使用快速模式時才移轉歷史。百分比僅供參考，不能判斷是否限速。

**English**　Relative speed (beta) follows the Codex picker automatically and separates Standard and 1.5× samples by model. Only use the Standard or 1.5× button in the speed panel if detection is wrong. Choose Auto to resume tracking. Only migrate history if all previous turns used Fast. These estimates cannot establish throttling.

The capsule reads a private client UI field. If it is unavailable, Local group is a statistical fallback. Only the first observed tier is pinned during a running turn. Changing the picker mid-turn takes effect next turn. Local overrides never change the actual service tier.

## Maintenance

Files and logs live under `%LOCALAPPDATA%\CodexCapsule`. The installer stages the new app before replacing the old one. Upgrades retain previous-* folders. Only when asked to uninstall, run the following and check its exit code and JSON. It leaves data and app files in place. Fully quitting Codex closes the port.

~~~powershell
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Uninstall-CodexCapsule.ps1 -Json
~~~
