
# TronClass Import PoC

此資料夾為 Deadline Radar 的 TronClass 待辦資料匯入概念驗證。

目前已驗證使用者自行登入 TronClass 後，
可透過 Chrome Extension 取得待辦資料，
並將作業清單傳入本機網站。

## 目錄結構

- `extension/`：Chrome Extension
- `site/`：本機匯入預覽測試頁面

## 測試方式

1. 進入 `site/` 資料夾。
2. 執行 `python -m http.server 5500`。
3. 開啟 Chrome 的 `chrome://extensions/`。
4. 啟用開發人員模式。
5. 載入未封裝項目，選擇 `extension/` 資料夾。
6. 登入海大 TronClass。
7. 開啟擴充功能並點擊「取得待辦事項」。
8. 點擊「匯入 Deadline Radar」。
9. 確認本機網站是否正確顯示作業清單。

## 目前限制

- 僅支援海大 TronClass。
- 目前只匯入 homework 類型。
- 目前僅支援 localhost:5500 測試環境。
- 尚未串接 Deadline Radar 正式後端。
- 尚未實作會員驗證、資料庫寫入及重複匯入處理。
- 不會要求或儲存使用者的學校帳密。
- 校方介接及公開發布授權尚未確認。

## 研究文件

詳細研究過程、方案比較及正式整合提案請參考：

[TronClass 待辦資料匯入研究](../../docs/tronclass-research.md)
