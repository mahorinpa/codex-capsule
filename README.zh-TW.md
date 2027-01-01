<div align="center">

<img src="docs/assets/logo.svg" width="66" alt="">

# Codex Capsule

致謝：本專案源自對 [Lumidarin/agy-capsule](https://github.com/Lumidarin/agy-capsule) 的喜愛，特此感謝原作者 **[Lumidarin](https://github.com/Lumidarin) 對社群的貢獻**。

**在 Codex 輸入框查看上下文、快取命中率、生成速度與剩餘額度。**

[English](README.en.md) · [简体中文](README.md) · 繁體中文

Windows 10/11 · Codex Desktop · Node.js 22.4+ · MIT

[安裝](#安裝) · [讓 Agent 安裝](#讓-agent-安裝) · [讀懂膠囊](#讀懂膠囊) · [常見問題](#常見問題)

<img src="docs/assets/hero-zh-TW.gif" width="900" alt="Codex 輸入框內嵌示範，移入游標依序查看上下文、相對速度與剩餘額度">

*使用範例對話與資料，在模擬的 Codex 輸入框中錄製實際膠囊的互動。*

</div>

Codex Capsule 僅將 agy-capsule 的**對話框內嵌膠囊**移植到 Windows 版 Codex，不包含原專案的其他功能。

安裝後照常開啟 Codex，膠囊會出現在權限與模型選單之間。將游標移到數字上可查看詳細資訊，按一下固定，按 Esc 或點選外部即可收起。

## 讀懂膠囊

<p align="center"><img src="docs/assets/zh-TW.png" width="610" alt="輸入框底欄與上下文、額度、速度百分比面板"></p>

| 指標 | 如何解讀 |
| --- | --- |
| 上下文 | 最近一次輸入量 ÷ 對話回報的有效視窗。將游標移到容量數字上，可查看模型預設值、最大可設定值和有效比例。彩色分段為估算。 |
| 快取 | 最近一次輸入中命中快取的比例。閒置 25 分鐘變黃、30 分鐘變紅，僅提醒記錄已久，無法確認伺服器快取是否失效。 |
| 生成速度 | 本輪輸出量（含思考）÷ 本輪耗時（含工具執行）。有首個 token 等待時間時會顯示 TTFT。 |
| 速度百分比 | 本輪均速 ÷ 相同模型及速度模式的歷史中位數。預設採用本帳號的全 Codex 歷史。 |
| 時鐘與日曆 | 分別顯示 5 小時與每週剩餘額度。將游標移到圖示上可查看重設倒數，顯示項目取決於可用資料。 |

### 速度百分比（測試）

這是 Codex Capsule 為 Codex 新增的實驗功能。**僅供參考，無法據此判斷帳號是否受到限速。** 工具執行和網路等待都計入本輪耗時，任務類型、樣本數與速度模式的標記也會影響結果。

例如，同一模型與速度模式的歷史中位數為 40 tok/s，本輪為 32 tok/s，膠囊就會顯示 **80%**，代表本輪比歷史中位數慢 20%。100% 代表歷史中位數，超過 100% 也很正常。

開啟主膠囊的**速度百分比（測試）**，點選獨立速度膠囊即可查看模式。預設**自動跟隨**目前對話的 Codex 速度選擇，依模型分開統計一般與 1.5 倍速。每輪以首次觀測到的模式為準，生成途中切換自下一輪生效。無法讀取介面時顯示「本機分組」，無法由目前選擇推斷過去的模式。

預設使用本帳號、全 Codex、全部歷史。每個模型的一般和 1.5 倍速分別記住選擇。帳號範圍可選此帳號或本機全部歷史，對話範圍可選此對話或全 Codex。兩個範圍可組合。tok/s 與百分比使用相同基準，低於 50% 為紅色，50% 至未滿 80% 為黃色，達到 80% 為綠色。短回覆只計輪數，無可比資料時不著色。

膠囊在本機讀取 Codex 主目錄中 `auth.json` 的 `tokens.account_id`，按輪次記錄加鹽後的識別碼，不儲存登入憑證。切換帳號不改變已歸屬的輪次。舊記錄和無法確認帳號的輪次僅在本機全部歷史中顯示。首次遷移時保留 `speed-baselines.json.pre-050` 備份。

- **僅在辨識不準確時使用模式按鈕**。點選「一般」或「1.5×」可手動修正此對話的統計分組，直到點選「恢復自動」。這只影響本輪與後續統計，不會改變 Codex 的實際速度。
- **將此對話歷史移至 1.5 倍速**僅適用於確認所有歷史輪次皆使用快速模式的對話。此操作會從一般速度組移除此對話已有的樣本，支援復原。此操作不會改變上方開關。
- 達到基準的 80% 顯示綠色，50% 至不足 80% 顯示黃色，低於 50% 顯示紅色。

## 安裝

1. 準備 Microsoft Store 版 Codex 和 [Node.js](https://nodejs.org/) 22.4 或更新版本。安裝程式使用 Windows PowerShell 5.1 和 .NET Framework。
2. 在 [**Releases**](https://github.com/mahorinpa/codex-capsule/releases/tag/v0.5.1) 下載 [Windows 安裝檔](https://github.com/mahorinpa/codex-capsule/releases/download/v0.5.1/codex-capsule-0.5.1-windows-x64.zip)，或選擇 **Code → Download ZIP** 下載原始碼。完整解壓縮後連按兩下 `Install.cmd`。
3. 完全結束 Codex，包括系統匣中的執行個體，再正常開啟。冷啟動時可能自動關閉並重新開啟一次。進入有輸入框的頁面即可看到膠囊。

執行前請核對 ZIP 的 SHA-256 與同版 .sha256 檔。重開 Codex 並進入對話後，首次驗證成功時，膠囊上方會短暫顯示確認提示。可用以下命令再次查詢。

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\CodexCapsule\app\Get-CapsuleStatus.ps1" -WaitSeconds 30
~~~

> [!IMPORTANT]
> 請只在可信任的裝置上安裝。監視程式會透過 127.0.0.1 上的本機 DevTools 連接埠接入 Codex，其他本機程序也可能透過此連接埠控制應用程式。安裝程式會為目前使用者註冊登入工作 `CodexCapsuleWatcher`，不修改官方程式檔案。

膠囊優先採用 Codex 頁面語言。頁面未指定語言時參考瀏覽器語言。支援繁體中文、簡體中文和英文，其他介面語言預設顯示英文。安裝程式會依 Windows 語言顯示，系統診斷可能使用其他語言。

升級時會將舊版保存在 `%LOCALAPPDATA%\CodexCapsule\previous-*`，並保留暫停自動重啟的設定。

### 讓 Agent 安裝

[Windows 安裝指南](docs/windows-install.md) · [回應檔](install.response.json)

~~~text
請從 https://github.com/mahorinpa/codex-capsule 的 v0.5.1 Release  安裝 Codex Capsule。依照 docs/windows-install.md 使用 install.response.json，先執行唯讀檢查。請勿結束 Codex 或修改捷徑。請回報版本、背景程式狀態，以及是否已在輸入框驗證嵌入。安裝後請說明速度模式預設自動跟隨，僅在辨識有誤時才需手動修正。
~~~

### 膠囊更新

**v0.5.1 修正了 Windows 上的 Skydive 啟動問題。** 膠囊重新開啟 Codex 時會保留套件身分。本次更新需要完整安裝包。若目前程序缺少身分，請在更新後儲存工作，完全結束 Codex 再開啟。執行 `Get-CapsuleStatus.ps1` 可分別查看 Windows 套件身分（`packageVerified`）和膠囊內嵌狀態（`verified`）。

**從 v0.3.9–v0.5.0 升級**　在主膠囊中檢查更新，點選「更新」後等待版本號變為 v0.5.1。若更新中斷，解壓縮 [v0.5.1 安裝包](https://github.com/mahorinpa/codex-capsule/releases/download/v0.5.1/codex-capsule-0.5.1-windows-x64.zip) 並執行 `Install.cmd` 覆蓋安裝，無需解除安裝。

從 v0.3.x 升級會下載完整安裝包。自 v0.4.0 起，相容更新只下載變更檔案或輕量執行包。

從 v0.4.2 起，更新器會優先讀取代理環境變數和 NO_PROXY，未指定代理時使用 Windows 系統設定。連線失敗或傳輸中斷時會嘗試系統 curl，仍會驗證下載網域和檔案雜湊。更新器不會修改系統代理。

速度浮窗分別顯示所選模型、檔位與時間範圍的完成輪數和有效樣本。輸出不足 64 個 token 的回覆僅計輪數。歷史在每輪結束時更新，百分比採用本輪開始前的中位數。

檢查失敗後依序於 5、15、30 分鐘後重試，之後每 30 分鐘重試。網路恢復時會提早再試，GitHub 限流時遵守指定等待時間。更新前已嵌入且 Codex 仍在執行時，若新版未通過嵌入驗證，安裝程式會嘗試還原舊版。

在主膠囊浮窗底部點「檢查更新」。預設每 6 小時向 GitHub 檢查一次正式版本。有新版時，將滑鼠移至更新膠囊即可查看版本。按下「更新」後才會下載 Windows ZIP、核對 SHA256 並重新載入膠囊，無需重啟 Codex。關閉「更新提醒」可停止背景檢查，仍可手動檢查。校驗檔與 ZIP 來自同一倉庫，可偵測下載損壞。

## 本機資料

膠囊從 `%CODEX_HOME%\sessions`（預設 `%USERPROFILE%\.codex\sessions`）讀取用量事件，從 `models_cache.json` 讀取模型容量，並使用用戶端已有的額度資料。無須額外向模型發出請求。速度記錄包括對話識別碼、模型、模式、時間與實測速度。共用資料目錄的帳號可能合併統計。

安裝檔案、記錄檔和 `speed-baselines.json` 預設位於 `%LOCALAPPDATA%\CodexCapsule`。自訂 Codex 主目錄時，速度檔案會存入該目錄下的 `CodexCapsule` 資料夾。回報問題時請勿公開對話檔案、個人記錄檔或速度資料庫。

## 常見問題

- **膠囊沒有出現？** 完全結束再啟動 Codex。已有執行個體、透過深層連結啟動、多個執行個體或拒絕重新啟動都可能影響載入。查看 `watcher.log` 是否出現 `Verified inline capsule`。官方介面更新也可能影響相容性。
- **使用 Codex Switcher？** 開啟 **Reopen Codex desktop after close**。應用程式須實際重新啟動才可接入，無須修改帳號切換工具。
- **更新**時完整解壓縮新版，再執行 `Install.cmd`。變更安裝目錄內的 JavaScript 模組會觸發熱重載。
- **解除安裝**時執行 `Uninstall.cmd`，然後完全結束 Codex 以關閉偵錯連接埠。登入工作會移除，安裝檔案、記錄檔和速度記錄會保留。

## 開發與致謝

[測試與發行檢查](docs/DEVELOPMENT.md) · [上游 Lumidarin/agy-capsule，提交 0376dc9](https://github.com/Lumidarin/agy-capsule/tree/0376dc9848ea0780a8686e5d0e3d92de1cd8d925) · [MIT 授權](LICENSE) · [第三方聲明](agy-capsule/THIRD-PARTY-NOTICES.md)

本專案由社群獨立維護，未經 OpenAI 或上游作者官方背書。
