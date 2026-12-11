
# TronClass Import PoC

此資料夾為 Deadline Radar 的 TronClass 待辦資料匯入概念驗證。

目前已驗證使用者自行登入 TronClass 後，
可透過 Chrome Extension 取得待辦資料，
並將作業清單傳入本機網站。

## 目錄結構

- `extension/`：Chrome Extension
- [`../../public/import.html`](../../public/import.html)：由 Express 提供的匯入預覽頁面

## 測試方式

1. 依照專案 [README](../../README.md#執行) 設定 MongoDB、Session 及 `APP_ORIGIN=http://localhost:3000`。
2. 在專案根目錄執行 `npm start`，確認 [匯入預覽頁](http://localhost:3000/import.html) 可開啟。
3. 開啟 Chrome 的 `chrome://extensions/`。
4. 啟用開發人員模式。
5. 載入未封裝項目，選擇 `extension/` 資料夾；若已安裝舊版，請重新載入並確認 localhost:3000 的存取權限。
6. 登入海大 TronClass。
7. 開啟擴充功能並點擊「取得待辦事項」。
8. 點擊「匯入 Deadline Radar」。
9. 確認 `http://localhost:3000/import.html` 是否正確顯示作業清單，不再啟動 port 5500 的 Python 伺服器。
10. 確認畫面上的 Deadline Radar 帳號後，點「確認匯入」，檢查回傳的新增、更新、未變更及略過筆數。

未登入時仍可預覽，只有點「登入後匯入」才會前往預留的 `/login/`。目前尚無該登入頁，測試時可另開 [Swagger UI](http://localhost:3000/docs/) 呼叫 `POST /login/` 登入，再回預覽頁點「重新檢查登入」。若已離開預覽頁，登入完成後請重新由擴充功能傳入資料。

可再次點「確認匯入」驗證去重：相同資料應計為未變更，不新增重複任務；截止時間延後時應更新任務，並將 `notified` 重設為 `false`。送出期間按鈕會停用，失敗時不會自動重送。

## 目前限制

- 僅支援海大 TronClass。
- 目前只匯入 homework 類型。
- 擴充功能目前僅連動 localhost:3000；正式網域需另外設定及驗證。
- 預覽頁已串接匯入 API；資料庫錯誤或網路中斷後可能已有部分資料寫入，可保留原批次手動重試。
- 不會要求或儲存使用者的學校帳密。
- 校方介接及公開發布授權尚未確認。

## 研究文件

詳細研究過程、方案比較及正式整合提案請參考：

[TronClass 待辦資料匯入研究](../../docs/tronclass-research.md)
