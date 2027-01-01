<div align="center">

<img src="docs/assets/logo.svg" width="66" alt="">

# Codex Capsule

This project grew out of our love for [Lumidarin/agy-capsule](https://github.com/Lumidarin/agy-capsule). **Thank you, [Lumidarin](https://github.com/Lumidarin), for your contribution to the community.**

**Context, cache, speed and quota in the Codex composer.**

English · [简体中文](README.md) · [繁體中文](README.zh-TW.md)

Windows 10/11 · Codex Desktop · Node.js 22.4+ · MIT

[Install](#install) · [Install with an agent](#install-with-an-agent) · [Read the numbers](#read-the-numbers) · [Troubleshooting](#troubleshooting)

<img src="docs/assets/hero-en.gif" width="900" alt="Hovering over context, relative speed and quota inside the Codex composer">

*Recorded with the real capsule in a simulated Codex composer using a sample chat and usage data.*

</div>

Codex Capsule brings only the **inline chat capsule** from agy-capsule to Codex for Windows. The original project’s other features are not included.

It adds a strip between the permission and model controls. Open Codex as usual. Hover over a number for details, click to pin, and press Esc or click elsewhere to dismiss.

## Read the numbers

<p align="center"><img src="docs/assets/en.png" width="610" alt="The inline strip and its context, quota and relative speed panels with sample data"></p>

| Indicator | What it measures |
| --- | --- |
| Context | Latest input tokens divided by the effective window reported by the chat. Hover over the fraction to see the model default, maximum and effective percentage. The colored segments are estimates. |
| Cache | Share of the latest input served from cache. Yellow at 25 minutes and red at 30 minutes are idle reminders. They cannot establish eviction. |
| Speed | Output tokens including reasoning divided by turn duration, including tools. TTFT appears when the first-token delay is available. |
| Relative speed | Turn average divided by the median of earlier eligible turns for this model and speed group. Defaults to all chats on this account. |
| Clock and calendar | Remaining five-hour and weekly quota, when available. Hover for reset times. |

### Relative speed (beta)

Codex Capsule adds this experimental comparison for Codex. **Use it as a rough guide only. It cannot establish whether your account is being throttled.** Turn time includes tool execution and network waits. Task mix, sample size and mode labels can also skew the result.

If the historical median for this model and speed group is 40 tok/s and this turn averages 32 tok/s, the capsule shows **80%**. That means this turn was 20% slower than the median. A reading above 100% is normal for a faster turn.

Enable **Relative speed (beta)** in the main panel, then click the speed capsule. **Auto** follows the Codex picker for this chat. Standard and 1.5× samples are grouped separately by model. The first observed selection is kept for the turn. Changes during generation apply next turn. **Local group** means the picker was unavailable. The current selection cannot identify past turns.

Each model and speed tier defaults to this account, all chats and all time. Combine This account or All on device with This chat or All chats. The selected comparison colors both tok/s and relative speed. Below 50% is red, 50% to under 80% is amber and 80% or more is green. Short replies count only as completions. Unavailable comparisons stay neutral.

The capsule reads `tokens.account_id` from the local Codex `auth.json` and stores a salted identifier for each observed turn. It does not store credentials. Switching accounts does not reassign previously attributed turns. Legacy and unattributed samples remain available under All on device. Migration preserves a `speed-baselines.json.pre-050` backup.

- **Use the tier button only to correct misidentification.** Click **Standard** or **1.5×** to override the group for this chat until you choose **Auto**. This affects statistics for the current and future turns only. It cannot change Codex speed.
- **Move chat history to 1.5×** moves past samples from this chat out of the standard group. Undo restores their previous groups. The switch stays unchanged. Use only if all previous turns were Fast.
- Green starts at 80%, amber at 50%, and red is below 50%.

## Install

1. Install the Microsoft Store edition of Codex and [Node.js](https://nodejs.org/) 22.4 or newer. The installer uses Windows PowerShell 5.1 and .NET Framework.
2. Download the [Windows ZIP](https://github.com/mahorinpa/codex-capsule/releases/download/v0.5.1/codex-capsule-0.5.1-windows-x64.zip) from [**Releases**](https://github.com/mahorinpa/codex-capsule/releases/tag/v0.5.1), or choose **Code → Download ZIP** for the source. Extract the entire folder and run `Install.cmd`.
3. Fully quit Codex, including the tray instance, then open it normally. On a fresh launch, Codex may close and reopen once. The capsule appears when the composer is visible.

After extraction, compare the ZIP SHA-256 with the matching .sha256 release asset before running anything. After reopening Codex, open a chat. A brief confirmation appears above the capsule on the first verified mount. To check again, run the command below.

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\CodexCapsule\app\Get-CapsuleStatus.ps1" -WaitSeconds 30
~~~

> [!IMPORTANT]
> Use this on a trusted computer. The watcher reopens Codex with a local DevTools port on 127.0.0.1. Other local processes could use that port to control the app. The installer registers a per-user logon task named `CodexCapsuleWatcher`. It does not patch the official application.

The strip follows the Codex page language, then the browser language if the page has none. English, Simplified Chinese and Traditional Chinese are supported. Other page languages use English. Installer status follows Windows. System diagnostics may use another language.

Upgrades keep the prior app under `%LOCALAPPDATA%\CodexCapsule\previous-*` and respect paused automatic relaunch.

### Install with an agent

[Windows agent guide](docs/windows-install.md) · [Response file](install.response.json)

~~~text
Install Codex Capsule from https://github.com/mahorinpa/codex-capsule/releases/tag/v0.5.1. Follow docs/windows-install.md and use install.response.json. Run the read-only checks first. Do not quit Codex or modify shortcuts. Report the version, watcher status and whether embedding was verified. After installation, explain automatic speed tracking and when to correct a misidentified tier.
~~~

### Capsule updates

**v0.5.1 on Windows** fixes missing package identity after Capsule reopens Codex. This could prevent Skydive from opening. The update requires the full installer. If the current process lacks package identity, save your work, quit Codex completely and reopen it after updating. Run `Get-CapsuleStatus.ps1` to check `packageVerified` (Windows identity) and `verified` (inline capsule) separately.

**Upgrading from v0.3.9–v0.5.0** Check for updates in the main popover, select **Update** and wait for v0.5.1. If interrupted, extract the [v0.5.1 ZIP](https://github.com/mahorinpa/codex-capsule/releases/download/v0.5.1/codex-capsule-0.5.1-windows-x64.zip) and run `Install.cmd` over the existing installation. No uninstall is needed.

Upgrades from v0.3.x use the full installer. From v0.4.0 onward, compatible updates download only changed files or a lightweight runtime package.

From v0.4.2 the updater respects proxy environment variables and NO_PROXY, then checks Windows proxy settings when no proxy is specified. It can retry interrupted transfers with system curl, keeping host checks and file verification. System proxy settings are never changed.

The speed panel shows completed turns and valid samples for the selected model, tier and time window. Replies under 64 output tokens count as completed turns only. History updates immediately. Relative speed uses the median from before this turn started.

Checks retry after 5, 15 and 30 minutes, then every 30 minutes. Network recovery can trigger an earlier check. GitHub rate limits take precedence. If an already embedded capsule fails verification while Codex is still running, the installer attempts to restore the previous version.

Select **Check updates** in the main popover. By default the capsule checks GitHub for stable releases every six hours. Hover over the update pill to review the version. Only **Update** downloads the Windows ZIP, verifies SHA256 and reloads the capsule without restarting Codex. Turn off **Update alerts** to disable background checks. Manual checks remain available. The checksum and ZIP come from the same repository and detect download corruption.

## Local data

The reader scans usage events in `%CODEX_HOME%\sessions` (default `%USERPROFILE%\.codex\sessions`) and reads model capacities from `models_cache.json`. It uses quota data already available to the client. No extra model request is needed. The speed history includes thread IDs, model and mode, timestamps and measured rates. It can combine accounts using the same data directory.

The default installation, logs and `speed-baselines.json` are under `%LOCALAPPDATA%\CodexCapsule`. A custom Codex home keeps the speed file under its own `CodexCapsule` folder. Do not publish session files, personal logs or the speed database with bug reports.

## Troubleshooting

- **No strip?** Fully exit and reopen Codex. A running instance, a deep link, multiple instances or a refused restart can prevent attachment. Check `watcher.log` for `Verified inline capsule`. Codex interface updates can break integration.
- **Using Codex Switcher?** Enable **Reopen Codex desktop after close**. The watcher needs an actual relaunch. No Switcher patch is required.
- **Update** by extracting a new build and running `Install.cmd` again. Installed JavaScript changes trigger a reload.
- **Uninstall** with `Uninstall.cmd`, then fully quit Codex to close the port. The task is removed. Installed files, logs and speed history remain on disk.

## Development and credits

See [testing and release checks](docs/DEVELOPMENT.md). Adapted from [Lumidarin/agy-capsule at 0376dc9](https://github.com/Lumidarin/agy-capsule/tree/0376dc9848ea0780a8686e5d0e3d92de1cd8d925). Independent community project, unaffiliated with OpenAI or the upstream author. [MIT license](LICENSE) · [Third-party notices](agy-capsule/THIRD-PARTY-NOTICES.md)
