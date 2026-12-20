
# TronClass Import PoC

此資料夾包含由概念驗證演進而來的 Chrome Extension v0.4.0，已隨 Deadline Radar v1.0 整合至 main。使用者自行登入 TronClass 後，可取得待辦作業、補充課程識別資訊並傳入正式匯入頁，由網站確認帳號後呼叫 Import API。

## v0.4.0 課名核對

在 `chrome://extensions` 重新載入下方對應的資料夾，確認版本為 0.4.0。兩版使用相同的課名規則，請一次只操作一版。兩版 v0.4.0 均已實測成功交接 11 筆作業。課程補查範圍受 TronClass API 回應及可取得的資料限制。

1. 在已登入的海大 TronClass 分頁點「取得待辦事項」，保持彈出視窗開啟。先讀作業，再依課程 ID 分頁查詢並補查缺漏課程。
2. 核對「資料庫系統（115-1 資工3B）」等課名。同批仍同名時會附上 `#課程ID`。查不到完整資訊時，作業會保留，傳送按鈕會停用。
3. 建議先重新取得。若接受重匯可能覆蓋既有課名，勾選「我已核對課名，同意繼續傳送」，再按「匯入 Deadline Radar」。重新取得時會清除先前的勾選狀態；只有再次出現缺漏警告時才需確認。
4. 檢查目的站的 `/import.html`、作業筆數、課名與台灣時間。傳入預覽頁不代表資料已寫入 MongoDB。

可從專案根目錄執行 `node --test test/tronclass-extension.test.js`。測試使用合成資料，實機仍須核對分頁與單課補查，詳見 [研究紀錄](../../docs/tronclass-research.md)。

彈出視窗分三行顯示課名、作業名稱及台灣時間。傳送時請保持彈出視窗開啟，擴充功能最多等待 60 秒確認交接。若逾時，分頁仍可能繼續載入。確認預覽站已就緒後，可回到 TronClass 再試。

## 目錄結構

- `extension/`：Render 正式網站使用的 Chrome Extension，預覽頁為 `https://deadline-radar-ls0q.onrender.com/import.html`。
- `extension-localhost/`：localhost 開發用 Chrome Extension，預覽頁為 `http://localhost:3000/import.html`。
- [`../../public/import.html`](../../public/import.html)：由 Express 提供的匯入預覽頁面

兩個擴充功能資料夾均可直接載入，各自的 `manifest.json` 只授權對應網站。
`popup.js` 從 manifest 的唯一一筆 `host_permissions` 取得目標 origin，供開啟預覽頁、驗證資料傳遞來源及顯示錯誤訊息使用。
兩份 `popup.js` 與 `popup.html` 維持相同內容，調整共用功能時須同步更新。

## Render 測試方式

1. 確認 [Render 匯入預覽頁](https://deadline-radar-ls0q.onrender.com/import.html) 可開啟；若服務正在啟動，先等待頁面載入完成。
2. 開啟 Chrome 的 `chrome://extensions/` 並啟用開發人員模式。
3. 載入未封裝項目，選擇 `extension/` 資料夾；若已安裝舊版，請重新載入並確認 Render 網站的存取權限。
4. 登入海大 TronClass。
5. 在已登入 TronClass 的分頁開啟擴充功能，點擊「取得待辦事項」，並保持彈出視窗開啟。
6. 檢查取得的作業筆數、課程名稱與截止時間，確認同名課程是否正確區分。
7. 若出現課程資訊缺漏警告，勾選「我已核對課名，同意繼續傳送」後再點擊「匯入 Deadline Radar」；資料完整時直接點擊即可。
8. 確認 Render 匯入預覽頁已開啟並正確顯示作業清單。此階段尚未寫入 MongoDB；需依下方「在預覽頁完成匯入」操作，確認後才會送出寫入請求。

## localhost 開發測試方式

1. 依照專案 [README](../../README.md#安裝與啟動) 設定 MongoDB、Session 及 `APP_ORIGIN=http://localhost:3000`。
2. 在專案根目錄執行 `npm start`，確認 [匯入預覽頁](http://localhost:3000/import.html) 可開啟。
3. 開啟 Chrome 的 `chrome://extensions/`。
4. 啟用開發人員模式。
5. 載入未封裝項目，選擇 `extension-localhost/` 資料夾；擴充功能名稱含有 localhost，方便辨識；若已安裝舊版，請重新載入並確認 localhost:3000 的存取權限。
6. 登入海大 TronClass。
7. 在已登入 TronClass 的分頁開啟擴充功能，點擊「取得待辦事項」，並保持 popup 開啟。
8. 核對作業筆數、課名及截止時間；若資訊不完整，確認課名覆寫風險。
9. 若出現缺漏警告，勾選「我已核對課名，同意繼續傳送」後點擊「匯入 Deadline Radar」；資料完整時直接點擊即可。
10. 確認 `http://localhost:3000/import.html` 正確顯示作業清單。此時僅完成預覽交接；如需寫入資料庫，依下方步驟在預覽頁確認匯入。port 5500 是歷史 PoC 的設定。

## 在預覽頁完成匯入

1. 核對預覽資料及「將匯入至」所顯示的 Deadline Radar 帳號。
2. 未登入時點「登入後匯入」，在新分頁登入後回到原預覽，點「重新檢查登入」。原預覽會保留。
3. 核對帳號及資料後點「確認匯入」。網頁呼叫同源 `POST /import/tronclass`，並附上 `X-Expected-User-Email`；若帳號不符，後端回傳 `409` 且不寫入該批次。
4. 成功時顯示新增課程、新增／更新／未變更／略過任務數，可關閉視窗或返回行事曆。若網路中斷或伺服器錯誤，可能已有部分資料寫入，核對後可手動重試。

兩版 Extension 已完成預覽資料交接實測，Import API 至 MongoDB 的端到端寫入與 Render 部署環境完整匯入均已通過期末人工驗收。後續開發測試請使用獨立開發資料庫；測試範圍與紀錄見 [Data Schema](../../docs/data-schema.md)。

## 目前限制

- 僅支援海大 TronClass。
- 目前只匯入 homework 類型。
- `extension/` 連動 Render 網站，`extension-localhost/` 僅供 localhost:3000 開發測試。
- 不會要求或儲存使用者的學校帳密。
- 校方介接及公開發布授權尚未確認。

## 研究文件

詳細研究過程、方案比較及現行整合說明請參考：

[TronClass 待辦資料匯入研究](../../docs/tronclass-research.md)
