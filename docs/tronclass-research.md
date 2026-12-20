# TronClass 待辦資料匯入研究與架構提案

- 專案：Deadline Radar
- 原始研究日期：2026/12/09
- 實作基準：v1.0（main `b8256ba`）
- 狀態：Extension v0.4.0、Import API、正式預覽及日曆串接已整合；正式環境端到端寫入已完成人工驗收

## 1. 研究目的

讓使用者將海大 TronClass 的作業及截止時間匯入 Deadline Radar，減少手動建立待辦的成本，並沿用現行行事曆、任務管理及期限預警。本研究比較直接 API 請求、第三方登入套件、手動 JSON 匯入及瀏覽器擴充功能，優先避免平台接觸學校帳密。

> 本文件保留早期技術研究、實驗結果及方案評估。第 2–7 節為歷史研究紀錄，第 8、10、12 節說明現行實作；第 9、11 節保留早期設計與分工提案。團隊已取消 Email 通知及每日排程。
> 正式資料欄位映射、資料庫調整、匯入 API 及更新規則，請參考 [TronClass Data Mapping](tronclass-mapping.md)。  

## 2. API 與登入機制

海大 TronClass 使用校方 CAS（Central Authentication Service）登入，登入頁位於 `https://tccas.ntou.edu.tw/cas/login`。實測可在正常登入後取得以下端點的 JSON：

```http
GET https://tronclass.ntou.edu.tw/api/todos?no-intercept=true
```

回應包含 `todo_list` 陣列。實際觀察到的欄位如下：

| 欄位 | 型別 | 說明 |
|---|---|---|
| id | number | 待辦識別碼 |
| course_id | number | 課程識別碼 |
| course_code | string | 課程代碼 |
| course_name | string | 課程名稱 |
| course_type | number | 課程類型代碼，語意未確認 |
| title | string | 待辦名稱 |
| end_time | string | UTC ISO 8601 截止時間 |
| type | string | 實測包含 homework、questionnaire |
| is_locked | boolean | 鎖定狀態 |
| is_student | boolean | 學生身分相關旗標 |
| prerequisites | array | 前置條件 |

早期研究取得 20 筆待辦，其中 12 筆 homework、8 筆 questionnaire。這是單一帳號於測試當下的資料，不代表 API 的完整類型或所有課程、已完成作業及考試。端點為觀察所得，未確認有公開介接契約或校方授權。

## 3. 方案 A：網站直接呼叫 API（目前不可行）

| 測試 | 結果 |
|---|---|
| 正常登入後直接開啟 API 網址 | HTTP 200，取得 JSON |
| 無登入狀態的無痕視窗開啟 API | 重新導向登入 |
| TronClass 分頁 Console 執行同源 fetch | 成功 |
| 同一瀏覽器 localhost:5500 執行跨來源 fetch，credentials: include | 失敗，觀察到 302 與 CORS 錯誤 |
| Node.js 未登入呼叫 API | HTTP 401 |

觀察到 Session Cookie 具有 SameSite=Lax、Secure、HttpOnly 屬性；跨站 fetch 不會因為另一個分頁已登入就自動取得該登入狀態。另觀察到 `Access-Control-Allow-Origin: *`，不符合瀏覽器允許帶憑證跨來源讀取的條件。302 的實際 Location 未確認。

結論：在目前不同來源的網站架構下，不能直接從 Deadline Radar 前端讀取已登入的 TronClass API。CORS 不等於伺服器端身分驗證；改用 Node.js proxy 也不會自動取得使用者的登入狀態。`no-cors` 亦無法讓前端讀取 opaque response。

## 4. 方案 B：第三方 API 套件（初步相容，暫不採用）

研究來源：[seven-317/Tronclass-API](https://github.com/seven-317/Tronclass-API)，npm `tronclass-api@4.1.0`，Node.js v24.19.0。已完成套件安裝（ignore-scripts）、ESM 載入、自訂海大 baseUrl、未登入 API 測試及 npm 發布版登入核心原始碼檢查。套件內建 AU、USC 設定，海大需自訂設定。

### 4.1 CAS 相容性

官方登入頁 GET 回傳 HTTP 200，表單 `fm1` 使用 POST，包含 username、password、captcha、lt、execution、_eventId、submit。Traditional CAS 判斷及驗證碼圖片選擇器均符合；Keycloak 判斷為 false。這僅證明表單結構初步相容，不代表實際登入成功。

### 4.2 原始碼評估

| 檔案 | 發現及影響 |
|---|---|
| dist/auth/cas-auth.js | savedCredentials 保留原始登入參數於記憶體；最多五次登入嘗試；支援 OCR callback；固定 execution 與驗證碼路徑；表單 action 缺少明確網域白名單；重新導向結束即標記登入成功，未驗證 API；invalidateSession 僅修改旗標 |
| dist/core/http-client.js | 使用 fetch-cookie、tough-cookie 管理 Cookie；預設三次網路錯誤重試，可能重送登入 POST；有請求頻率限制 |
| dist/index.js | call/callJson 依登入旗標觸發 reAuthenticate，未在此處依 401 自動更新 Session |
| dist/api/todos.js | 直接 GET /api/todos 並回傳 todo_list，不經 callJson；與已驗證帶 query 的端點是否等價尚未確認 |

未發現上述核心程式直接將帳密寫入資料庫，但不能據此保證整個套件及依賴安全。未使用真實學校帳密登入、未執行 OCR、未驗證登入後資料取得或長期 Session 更新。

結論：有技術潛力，但目前不建議正式網站代為登入。帳密處理、重試、驗證碼、Session 生命週期及校方授權都會增加風險與維護成本。此方案並非已證明無法登入。

### 4.3 其他 CAS 參考

另參考 [EVENTOU](https://github.com/rlongdragon/EVENTOU) 的 CAS 登入設計。該專案文件描述校方 CAS service 網域限制；此為第三方專案說明，並非已核實的校方政策。即使能使用 CAS 驗證 Deadline Radar 使用者身分，也不等於取得 TronClass API 的資料存取權。現階段不修改既有會員登入機制。

## 5. 方案 C：手動 JSON 匯入（可行，備援）

使用者正常登入官方網站後開啟 API，將 JSON 儲存於本機。Node.js 使用 JSON.parse 讀取 todo_list 並列出課程、標題、類型及截止時間，實測成功取得 20 筆資料。v1.0 未提供手動 JSON 檔案上傳介面；已有接受 JSON 的 Import API，Extension 為正式操作方式。

優點是不需安裝擴充功能或交付學校帳密；缺點是操作繁瑣，需使用者自行取得檔案。可作為擴充功能不可用時的備援，不是主要操作流程。

## 6. 方案 D：Chrome Extension（歷史 PoC，正式採用）

使用 Manifest V3、activeTab、scripting，在使用者主動點擊後於已登入的 TronClass 分頁執行同源 fetch。瀏覽器沿用正常登入狀態，擴充功能不讀取 Cookie 值、不收集學校帳密。

### 6.1 v0.1.0：取得資料

實測 HTTP 200、20 筆待辦（12 homework、8 questionnaire）。依測試者回報，已登入、切換其他網站、登出、重新登入四種情境均符合預期。

### 6.2 v0.2.0：網站連動

新增本機網站 host permission `http://localhost:5500/*`。取得資料後篩選 homework，保留 id、course_id、course_name、title、end_time、type；顯示時使用 Asia/Taipei 時區。點擊匯入後開啟本機 import.html，透過 chrome.scripting.executeScript 將 JSON 放入頁面的隱藏 textarea（payload），觸發 input 事件顯示預覽。程式檢查目標 origin 與 pathname，未將資料放在 URL 中。

| 驗證項目 | 結果 |
|---|---|
| 顯示真實課程及作業 | 通過 |
| UTC 截止時間轉換台灣時間 | 通過 |
| 自動開啟本機匯入頁 | 通過（測試者回報） |
| 網站接收並預覽資料 | 通過（測試者回報） |
| 不需手動下載或複製 JSON | 通過（測試者回報） |

v0.2.0 當時只驗證單一 Chrome 環境及本機預覽頁，未驗證 Render、會員登入、正式 API、MongoDB 寫入或多使用者。PoC 的隱藏欄位不是安全邊界，不能當作可信資料來源；正式版本需驗證登入、來源及內容。擴充功能安裝、校方授權及瀏覽器支援仍待確認。

## 7. 方案比較與結論

| 評估項目 | 網站直接呼叫 API | 第三方 API 套件 | 手動 JSON 匯入 | Chrome Extension |
| --- | --- | --- | --- | --- |
| 實驗結果 | 失敗 | 部分通過 | 成功 | 成功 |
| 一鍵匯入 | 目前不可行 | 尚未驗證 | 不支援 | PoC 驗證成功 |
| 是否需處理學校帳密 | 否 | 是 | 否 | 否 |
| 每日背景同步 | 目前不可行 | 尚未驗證 | 不支援 | 尚未實作 |
| 額外安裝需求 | 無 | 後端套件 | 無 | 瀏覽器擴充功能 |
| 採用建議 | 不採用 | 暫不採用 | 備援方案 | 主要方案 |

綜合上述實驗結果，當時建議以 Chrome Extension 作為主要匯入方案；v1.0 已正式採用此方案，並保留手動 JSON 匯入作為備援方案。

Chrome Extension 已完成待辦資料取得及本機網站連動的概念驗證，不需要由 Deadline Radar 處理使用者的學校帳密。

後續 v1.0 已完成會員驗證、資料庫寫入及重複匯入機制的程式整合；正式環境完整匯入已驗收；校方介接及公開發布授權仍待確認。

## 8. 正式整合架構（v1.0）

```mermaid
flowchart TD
    A[使用者正常登入 TronClass] --> B[Chrome Extension 同源取得待辦]
    B --> C[Deadline Radar 匯入預覽頁]
    C --> D{Deadline Radar 已登入?}
    D -->|否| E[新分頁登入後回原預覽重查]
    E --> D
    D -->|是| F[確認帳號及匯入]
    F --> G[Express Import API]
    G --> H[(MongoDB courses / tasks)]
    H --> I[行事曆與任務期限預警]
```

正式版本由網站呼叫同源 Import API。使用者確認帳號及內容，未登入時可開啟新分頁登入並回原預覽重新檢查。送出前重新查詢帳號並附上 `X-Expected-User-Email`，後端與 Session 比對，不符回傳 `409`。待辦不放入 URL 或持久儲存。期限預警使用本地資料庫及前端倒數與顏色，沒有每日寄信或背景同步。

## 9. 資料庫變更提案（歷史設計）

依先前對 backend commit `0f93014` 的分析，courses 使用 name、owner、createAt、updateAt；tasks 使用 title、endTime、course_id（本地 ObjectId）、type、description、owner、createAt、updateAt。owner 來自會員 Session 的 email。這是早期提案基準，後續來源欄位及複合索引均已實作；現行規格見 [Data Schema](data-schema.md) 與 [Mapping](tronclass-mapping.md)。以下保留當時的提案措辭。

| Collection | 建議新增欄位 | 型別 | 說明 |
|---|---|---|---|
| courses | source | string | manual / tronclass |
| courses | externalCourseId | string | TronClass course_id 正規化為字串 |
| tasks | source | string | manual / tronclass |
| tasks | externalId | string | TronClass id 正規化為字串 |
| tasks | syncedAt | Date | 最後成功匯入時間 |

舊資料可視為 manual，不強制立即遷移；新增欄位應與既有 CRUD 相容。若未來支援多校，需加入來源實例識別。

### 9.1 欄位映射

| TronClass | Deadline Radar | 規則 |
|---|---|---|
| course_id | courses.externalCourseId | 轉字串 |
| course_name | courses.name | 驗證非空 |
| id | tasks.externalId | 轉字串 |
| title | tasks.title | 驗證非空 |
| end_time | tasks.endTime | 驗證有效日期，儲存 BSON Date（UTC） |
| type | tasks.type | MVP 僅 homework |
| course_id | tasks.course_id | 先找到或建立本地課程，再使用其 ObjectId |
| 無 | owner | 從伺服器 Session 取得，不信任前端提供值 |
| 無 | description | 預設空字串 |
| 無 | createAt / updateAt / syncedAt | 由伺服器產生 |

問卷暫時排除，考試尚未取得實際 type 範例，不自行推定映射。截止時間儲存 UTC，顯示時轉 Asia/Taipei，不重複加八小時。

### 9.2 去重及更新策略

- 課程建議以 owner + source + externalCourseId 辨識；待辦以 owner + source + 本地 course_id + type + externalId 辨識。外部 ID 唯一性範圍尚未確認，先採保守複合鍵。
- 建議建立僅適用於有效 TronClass 外部識別欄位的 partial unique indexes，避免影響手動資料；以 atomic upsert 及 duplicate key 處理防止併發重複新增。
- 第一次匯入新增課程及作業；再次匯入相同資料不重複新增；截止時間變動則依團隊確認的更新策略處理。
- 不以課程名稱或作業標題作唯一鍵，不自動合併同名手動課程。可在預覽頁提供手動對應，是否納入 MVP 待討論。
- 不因某筆資料從 todo_list 消失就刪除本地待辦，因為消失可能代表完成、過期或 API 篩選。
- 建議來源欄位（標題、截止時間）由 TronClass 更新，使用者自訂 description 保留；若允許手動修改來源欄位，需決定覆寫或提示衝突。課程刪除後再次匯入是否重建亦需確認。

## 10. Import API 規格（已實作）

已實作 `POST /import/tronclass`，沿用 Express Session。前端傳送預覽確認後的資料，不傳送 owner、學校帳密、Cookie 或 Session token。

以下為合成範例：

```json
{
  "items": [
    {
      "id": 10001,
      "course_id": 20001,
      "course_name": "示範課程",
      "title": "Exercise 01",
      "end_time": "2026-12-15T15:59:00Z",
      "type": "homework"
    }
  ]
}
```

成功回傳（數值為示意）：

```json
{
  "coursesCreated": 1,
  "tasksCreated": 1,
  "tasksUpdated": 0,
  "tasksUnchanged": 0,
  "tasksSkipped": 0
}
```

後端先驗證請求與批次內容，限制 200 筆及 256 KiB，檢查 Session、Origin 與帳號核對 Header。格式錯誤回傳 400、未登入 401、來源不符 403、帳號不符 409、超量 413、不支援編碼 415。每筆課程及任務使用 Transaction，部分失敗回傳 500，可能已有先前項目寫入，可手動重試。詳細契約見 [OpenAPI](openapi/import.yaml)。

## 11. 團隊待討論事項與分工建議（歷史提案）

以下是早期規劃紀錄，現行分工見 README，功能狀態以第 8、10、12 節及現行資料對應文件為準。

| 項目 | 需確認的變更 | 建議負責 |
|---|---|---|
| 採用方案 | 是否以 Extension 為主要匯入方式，JSON 為備援 | 全組 |
| DB schema | 新增來源欄位、partial unique indexes、舊資料相容性 | 後端與資料負責人 |
| Import API | 路徑、payload、回傳格式、批次失敗處理 | 後端 |
| 課程對應 | 是否自動建立課程、是否允許對應手動課程 | 全組 |
| 更新策略 | 截止日變更、手動修改、刪除後再匯入 | 全組 |
| 任務類型 | 是否維持 homework/test，問卷是否納入 | 全組 |
| 前端 | 匯入預覽頁、確認按鈕、結果提示、未登入處理、設定頁安裝說明 | 前端 |
| Extension | 正式目標網域、最小權限、錯誤處理、版本與安裝方式 | 資料負責人（提案） |
| 部署 | Render HTTPS、Session cookie、反向代理設定、正式頁面連動 | 後端與前端 |
| 提醒 | 原規劃沿用每日掃描，後續團隊已取消；現行使用前端期限預警 | 後端 |
| 授權 | 確認校方是否允許此介接、資料使用及擴充功能發布 | 全組 |

上述分工僅為建議，未經組員同意不視為已指派。正式環境不得收集學校帳密、匯出 Cookie 或將個人待辦寫入公開 repo。使用者應能確認匯入內容及刪除本地資料；擴充功能正式版僅授權必要網域，使用 HTTPS，避免在 URL、日誌或長期儲存保留待辦。PoC 的 DOM 傳遞方式需配合正式頁面及登入流程重新驗證。

## 12. 重現方式及後續驗收

### 12.1 v0.4.0 課程識別資訊

下列端點來自團隊登入後的 DevTools 觀察與局部測試。新版 Extension 有 Mock 測試，兩版亦已有成功交接 11 筆作業的人工紀錄；阻擋學期 API 時仍保留作業並提示降級風險。實際課程查詢範圍受來源 API 回應限制。所有查詢都在海大 TronClass 分頁同源執行，不讀取或轉交登入憑證。

| 端點 | 已觀察資料及使用方式 |
| --- | --- |
| GET `/api/todos?no-intercept=true` | 從 `todo_list` 篩出 homework，依 course_id 去重查詢，保留所有作業 |
| POST `/api/my-courses` | JSON 查詢 ongoing、recently_started，每頁 10 筆。courses 含 id、name、course_code、subject_code、academic_year_id、semester_id 及 department、grade、klass 的 id/name |
| GET `/api/my-academic-years?fields=id,name,sort,is_active` | academic_years 依 id 取 name |
| GET `/api/my-semesters?` | semesters 依 id 取 real_name，檢查 academic_year_id |
| GET `/api/courses/{course_id}?fields=id,name,subject_code,academic_year,semester,grade,klass` | 早期研究已驗證基本投影；v0.4.0 額外查詢 `department(id,name)`，支援直接物件或 course 包裝，回應格式受 TronClass API 契約限制 |

課程清單、年度及學期並行取得。從第 1 頁開始，找到所需 ID 即停止。防禦性兼容頂層或 pagination 下的 total_pages、page_count、pages、total_count、total、has_more，未取得完整公開 API 契約。無明確續頁資訊時遇短頁停止，空頁、未增加 ID 或達 50 頁也停止。ongoing 可能漏掉歷年課程，缺漏 ID 各補查一次，最多三個並行。待辦請求上限 10 秒，補充查詢單次最多 4 秒，共用 12 秒預算。

跨頁、歷年課程、單課回應格式、未知系所及 ID 為 0 的資料屬外部來源差異，程式提供分頁、補查與降級處理。若資訊不足，沿用已取得的作業並要求確認，詳見[課名規則](tronclass-mapping.md)。現行預覽頁已串接 `POST /import/tronclass`，正式環境完整寫入已完成驗收。

### 12.2 兩版預覽頁與驗收

原研究使用 PoC v0.2.0 的 `site/import.html` 與 port 5500。自 v0.3.0 起使用 Express 的 `public/import.html`。v0.4.0 的 Render 版與 localhost:3000 版沿用各自的網址及權限，完整步驟見 [PoC README](../poc/tronclass/README.md)。正式環境正常匯入流程已完成端到端驗收。

**整體驗收結果**

v1.0 已完成預定功能測試及人工驗收。兩版 Extension 均完成預覽交接，Render 完整匯入流程已驗證至 MongoDB 寫入。自動化測試涵蓋登入、帳號隔離、重匯、資料驗證、部分失敗重試及 Extension 異常處理。匯入資料可透過日曆與任務頁 API 顯示；詳細測試紀錄見 [TronClass Mapping](tronclass-mapping.md#10-測試與驗收結果) 及 [Data Schema](data-schema.md)。

## 13. 研究證據與限制

依據：本機瀏覽器 Network/Console 實驗、Node.js 測試輸出、`tronclass-api@4.1.0` 四份核心 JS 原始碼、PoC v0.1.0/v0.2.0 程式及測試者截圖與回報。v0.2.0 網站接收結果依測試者回報，現有截圖顯示擴充功能端預覽。上述為原研究階段的驗證範圍。v1.0 的本機測試紀錄為 261 項、260 通過、1 跳過；文件測試 11 通過。真實 MongoDB 整合測試於 2026/12/14 通過，詳細紀錄見 [Data Schema](data-schema.md)。完整安全稽核及校方政策查證仍未執行。提交 PR 時建議附 PoC 原始碼及去識別化截圖，不提交真實 todos.json、帳密、Cookie、Session ID、node_modules 或 .env。

**最終方案：** v1.0 採用 Chrome Extension、網站預覽及 Express 匯入 API。手動 JSON 為研究備援方案，未提供上傳介面；正式環境完整寫入已驗收；校方介接及公開發布授權仍待確認。
