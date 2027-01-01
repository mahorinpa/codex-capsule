<div align="center">

<img src="docs/assets/logo.svg" width="66" alt="">

# Codex Capsule

致谢：本项目基于对 [Lumidarin/agy-capsule](https://github.com/Lumidarin/agy-capsule) 的喜爱衍生而来，特此感谢原作者 **[Lumidarin](https://github.com/Lumidarin) 对社区的贡献**。

**在 Codex 输入框里查看上下文、缓存命中率、生成速度和剩余额度。**

[English](README.en.md) · 简体中文 · [繁體中文](README.zh-TW.md)

Windows 10/11 · Codex Desktop · Node.js 22.4+ · MIT

[安装](#安装) · [让 Agent 安装](#让-agent-安装) · [读懂胶囊](#读懂胶囊) · [常见问题](#常见问题)

<img src="docs/assets/hero-zh-CN.gif" width="900" alt="Codex 输入框内嵌演示，依次悬停查看上下文、速度百分比和剩余额度">

*使用示例对话和数据，在模拟的 Codex 输入框中录制真实胶囊的悬停交互。*

</div>

Codex Capsule 仅将 agy-capsule 的**对话框内嵌胶囊**移植到 Windows 版 Codex，不包含原项目的其他功能。

安装后照常打开 Codex，胶囊会出现在权限与模型控件之间。悬停查看详情，单击固定，按 Esc 或单击外部收起。

## 读懂胶囊

<p align="center"><img src="docs/assets/zh-CN.png" width="610" alt="输入框底栏与上下文、额度、速度百分比面板"></p>

| 指标 | 如何理解 |
| --- | --- |
| 上下文 | 最近一次输入量 ÷ 本会话报告的有效窗口。悬停容量数字可查看模型默认值、最大可配置值和有效比例。彩色分段为估算。 |
| 缓存 | 最近一次输入中命中缓存的比例。闲置 25 分钟变黄、30 分钟变红，仅提醒记录已久，无法确认服务端缓存是否失效。 |
| 生成速度 | 本轮输出量（含思考）÷ 本轮用时（含工具执行）。有首个 token 等待时间时显示 TTFT。 |
| 速度百分比 | 本轮均速 ÷ 同模型、同速度档位的历史中位数。默认选择本账号的全 Codex 历史。 |
| 时钟和日历 | 分别显示 5 小时和每周剩余额度。悬停查看重置倒计时，实际项目取决于可用数据。 |

### 速度百分比（测试）

这是 Codex Capsule 为 Codex 新增的实验功能。**仅供参考，不能据此判断账号是否被限速。** 工具执行和网络等待都计入本轮用时，任务类型、样本数量和档位标记也会影响结果。

例如，同模型、同档位的历史中位数为 40 tok/s，本轮为 32 tok/s，胶囊就显示 **80%**，表示本轮比历史中位数慢 20%。100% 代表历史中位数，超过 100% 也正常。

开启主胶囊里的**速度百分比（测试）**，点击独立速度胶囊即可查看档位。默认**自动跟随**当前会话的 Codex 速度选择，按模型分别统计普通和 1.5 倍速。每轮以首次观测到的档位为准，生成中切换从下一轮生效。未能读取界面时显示「本地分组」，不能凭当前选择推断旧轮次。

默认使用本账号、全 Codex、全历史。每个模型的普通和 1.5 倍速分别记忆选择。账号范围可选本账号或本机全部历史，会话范围可选本会话或全 Codex。两个范围可以组合。tok/s 和百分比共用所选基准，低于 50% 为红色，50% 至不足 80% 为黄色，达到 80% 为绿色。短回复仅计轮数，缺少可比数据时不着色。

胶囊在本机读取 Codex 主目录中 `auth.json` 的 `tokens.account_id`，按轮次记录加盐后的标识，不保存登录凭据。切号不改变已经归属的轮次。旧记录和不能确定账号的轮次仅在本机全部历史中显示。首次迁移时保留 `speed-baselines.json.pre-050` 备份。

- **仅在识别不准确时使用档位按钮**。点击「普通」或「1.5×」可手动纠正当前会话的统计分组，直到点击「恢复自动」。这只影响本轮及后续统计，不改变 Codex 的实际速度。
- **将本会话历史移至 1.5 倍速**仅适用于确认过去所有轮次都使用快速档的会话。该操作会从常规组移出本会话已有样本，支持撤销。该操作不会改变上方开关。
- 达到基准的 80% 显示绿色，50% 至不足 80% 显示黄色，低于 50% 显示红色。

## 安装

1. 准备 Microsoft Store 版 Codex 和 [Node.js](https://nodejs.org/) 22.4 或更高版本。安装器使用系统自带的 Windows PowerShell 5.1 和 .NET Framework。
2. 在 [**Releases**](https://github.com/mahorinpa/codex-capsule/releases/tag/v0.5.1) 下载 [Windows 安装包](https://github.com/mahorinpa/codex-capsule/releases/download/v0.5.1/codex-capsule-0.5.1-windows-x64.zip)，或用 **Code → Download ZIP** 下载源码。完整解压后双击 `Install.cmd`。
3. 完全退出 Codex，包括托盘中的实例，再正常打开。冷启动时可能自动关闭并重开一次。进入有输入框的页面即可看到胶囊。

运行前请核对 ZIP 的 SHA-256 与同版 .sha256 文件。重开 Codex 并进入对话后，首次验证成功时，胶囊上方会短暂显示确认提示。可用以下命令再次查询。

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\CodexCapsule\app\Get-CapsuleStatus.ps1" -WaitSeconds 30
~~~

> [!IMPORTANT]
> 仅建议在可信设备上安装。监视器会通过 127.0.0.1 上的本地 DevTools 端口接入 Codex，其他本机进程也可能通过该端口控制应用。安装器会注册当前用户的登录任务 `CodexCapsuleWatcher`，不修改官方程序文件。

胶囊优先跟随 Codex 页面语言。页面未声明语言时参考浏览器语言。支持简体中文、繁体中文和英文，其他界面语言回退到英文。安装器跟随 Windows 语言，系统诊断可能使用其他语言。

升级时旧版保存在 `%LOCALAPPDATA%\CodexCapsule\previous-*`，已暂停的自动重开设置会保留。

### 让 Agent 安装

[Windows 安装指南](docs/windows-install.md) · [应答文件](install.response.json)

~~~text
请从 https://github.com/mahorinpa/codex-capsule 的 v0.5.1 Release  安装 Codex Capsule。按 docs/windows-install.md 操作，使用 install.response.json，先运行只读检查。不要退出 Codex 或修改快捷方式。请报告版本、后台运行状态，以及是否已在输入框验证内嵌。安装后请说明速度档位默认自动跟随，仅在识别有误时才需要手动纠正。
~~~

### 胶囊更新

**v0.5.1 修复了 Windows 上的 Skydive 启动问题。** 胶囊重开 Codex 时会保留程序包身份。本次更新需要完整安装包。如果当前进程已缺少身份，请在更新后保存工作，完全退出 Codex 再打开。运行 `Get-CapsuleStatus.ps1` 可分别查看 Windows 包身份（`packageVerified`）和胶囊内嵌状态（`verified`）。

**从 v0.3.9–v0.5.0 升级**　在主胶囊中检查更新，点击「更新」后等待版本号变为 v0.5.1。若更新中断，解压 [v0.5.1 安装包](https://github.com/mahorinpa/codex-capsule/releases/download/v0.5.1/codex-capsule-0.5.1-windows-x64.zip) 并运行 `Install.cmd` 覆盖安装，无需卸载。

从 v0.3.x 升级会下载完整安装包。自 v0.4.0 起，兼容更新只下载变更文件或轻量运行包。

从 v0.4.2 起，更新器优先读取代理环境变量和 NO_PROXY，未指定代理时使用 Windows 系统设置。连接失败或传输中断时会尝试系统 curl，仍会验证下载域名和文件哈希。更新器不会修改系统代理。

速度浮窗分别显示所选模型、档位和时间范围的完成轮数与有效样本。输出不足 64 个 token 的回复仅计轮数。历史在每轮结束时更新，百分比使用本轮开始前的中位数。

检查失败后依次在 5、15、30 分钟后重试，之后每 30 分钟重试。网络恢复时会提前再试，GitHub 限流时遵守指定等待时间。更新前已内嵌且 Codex 仍在运行时，若新版未通过内嵌验证，安装器会尝试恢复旧版。

在主胶囊浮窗底部点击「检查更新」。默认每 6 小时向 GitHub 检查一次正式版本，有新版时会显示独立更新胶囊。悬停查看版本，点击「更新」才会下载 Windows ZIP、校验 SHA256 并重新加载胶囊。无需重启 Codex。关闭「更新提醒」可停止后台检查，仍可手动检查。校验文件与 ZIP 来自同一仓库，可检测下载损坏。

## 本地数据

胶囊从 `%CODEX_HOME%\sessions`（默认 `%USERPROFILE%\.codex\sessions`）读取用量事件，从 `models_cache.json` 读取模型容量，并复用客户端已有的额度数据。无需额外发起模型请求。速度记录包括会话标识、模型、档位、时间和实测速率。共用数据目录的账号可能合并统计。

安装文件、日志和 `speed-baselines.json` 默认位于 `%LOCALAPPDATA%\CodexCapsule`。自定义 Codex 主目录时，速度文件保存在该目录下的 `CodexCapsule` 文件夹。反馈问题时请勿公开会话文件、个人日志或速度数据库。

## 常见问题

- **胶囊没有出现？** 完全退出再启动 Codex。已有实例、深链启动、多实例或拒绝重开都可能影响挂载。查看 `watcher.log` 是否出现 `Verified inline capsule`。官方界面更新也可能影响兼容性。
- **使用 Codex Switcher？** 开启 **Reopen Codex desktop after close**。只有应用实际重开后才能接入，无需修改切号工具。
- **更新**时完整解压新版，再运行 `Install.cmd`。修改安装目录内的 JavaScript 模块会触发热重载。
- **卸载**时运行 `Uninstall.cmd`，然后完全退出 Codex 关闭调试端口。登录任务会移除，安装文件、日志和速度记录会保留。

## 开发与致谢

[测试与发布检查](docs/DEVELOPMENT.md) · [上游 Lumidarin/agy-capsule，提交 0376dc9](https://github.com/Lumidarin/agy-capsule/tree/0376dc9848ea0780a8686e5d0e3d92de1cd8d925) · [MIT 许可](LICENSE) · [第三方声明](agy-capsule/THIRD-PARTY-NOTICES.md)

本项目由社区独立维护，未经 OpenAI 或上游作者官方背书。
