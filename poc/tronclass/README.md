
# TronClass Import PoC

此資料夾為 Deadline Radar 的 TronClass 待辦資料匯入概念驗證。

目前已驗證使用者自行登入 TronClass 後，
可透過 Chrome Extension 取得待辦資料，
並將作業清單傳入 Deadline Radar 的匯入預覽頁。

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
5. 開啟擴充功能並點擊「取得待辦事項」。
6. 點擊「匯入 Deadline Radar」。
7. 確認開啟 `https://deadline-radar-ls0q.onrender.com/import.html` 並正確顯示作業清單。

## localhost 開發測試方式

1. 依照專案 [README](../../README.md#執行) 設定 MongoDB、Session 及 `APP_ORIGIN=http://localhost:3000`。
2. 在專案根目錄執行 `npm start`，確認 [匯入預覽頁](http://localhost:3000/import.html) 可開啟。
3. 開啟 Chrome 的 `chrome://extensions/`。
4. 啟用開發人員模式。
5. 載入未封裝項目，選擇 `extension-localhost/` 資料夾；擴充功能名稱含有 localhost，方便辨識；若已安裝舊版，請重新載入並確認 localhost:3000 的存取權限。
6. 登入海大 TronClass。
7. 開啟擴充功能並點擊「取得待辦事項」。
8. 點擊「匯入 Deadline Radar」。
9. 確認 `http://localhost:3000/import.html` 是否正確顯示作業清單，不再啟動 port 5500 的 Python 伺服器。

## 目前限制

- 僅支援海大 TronClass。
- 目前只匯入 homework 類型。
- `extension/` 連動 Render 網站，`extension-localhost/` 僅供 localhost:3000 開發測試。
- 後端匯入 API 已實作，預覽頁的寫入操作仍待整合。
- 不會要求或儲存使用者的學校帳密。
- 校方介接及公開發布授權尚未確認。

## 研究文件

詳細研究過程、方案比較及正式整合提案請參考：

[TronClass 待辦資料匯入研究](../../docs/tronclass-research.md)
