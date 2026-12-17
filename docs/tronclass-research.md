# TronClass 待辦資料匯入研究與架構提案

- 專案：Deadline Radar
- 更新日期：2026/12/09
- 狀態：PoC 驗證完成，正式整合規格待團隊確認

## 1. 研究目的

讓使用者將海大 TronClass 的作業及截止時間匯入 Deadline Radar，減少手動建立待辦的成本，並沿用既有行事曆及 Email 提醒功能。本研究比較直接 API 請求、第三方登入套件、手動 JSON 匯入及瀏覽器擴充功能，優先避免平台接觸學校帳密。

> 本文件主要記錄 TronClass 匯入的技術研究、實驗結果及方案評估。  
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

本次取得 20 筆待辦，其中 12 筆 homework、8 筆 questionnaire。這是單一帳號於測試當下的資料，不代表 API 的完整類型或所有課程、已完成作業及考試。端點為觀察所得，未確認有公開介接契約或校方授權。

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

使用者正常登入官方網站後開啟 API，將 JSON 儲存於本機。Node.js 使用 JSON.parse 讀取 todo_list 並列出課程、標題、類型及截止時間，實測成功取得 20 筆資料。正式網站的上傳、驗證及寫入尚未實作。

優點是不需安裝擴充功能或交付學校帳密；缺點是操作繁瑣，需使用者自行取得檔案。可作為擴充功能不可用時的備援，不是主要操作流程。

## 6. 方案 D：Chrome Extension（PoC 成功，建議採用）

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

目前只驗證單一 Chrome 環境及本機預覽頁，未驗證 Render、會員登入、正式 API、MongoDB 寫入或多使用者。PoC 的隱藏欄位不是安全邊界，不能當作可信資料來源；正式版本需驗證登入、來源及內容。擴充功能安裝、校方授權及瀏覽器支援仍待確認。

## 7. 方案比較與結論

| 評估項目 | 網站直接呼叫 API | 第三方 API 套件 | 手動 JSON 匯入 | Chrome Extension |
| --- | --- | --- | --- | --- |
| 實驗結果 | 失敗 | 部分通過 | 成功 | 成功 |
| 一鍵匯入 | 目前不可行 | 尚未驗證 | 不支援 | PoC 驗證成功 |
| 是否需處理學校帳密 | 否 | 是 | 否 | 否 |
| 每日背景同步 | 目前不可行 | 尚未驗證 | 不支援 | 尚未實作 |
| 額外安裝需求 | 無 | 後端套件 | 無 | 瀏覽器擴充功能 |
| 採用建議 | 不採用 | 暫不採用 | 備援方案 | 主要方案 |

綜合上述實驗結果，建議以 Chrome Extension 作為主要匯入方案，並保留手動 JSON 匯入作為備援方案。

Chrome Extension 已完成待辦資料取得及本機網站連動的概念驗證，不需要由 Deadline Radar 處理使用者的學校帳密。

正式環境的會員驗證、資料庫寫入、重複匯入處理及校方介接授權，仍需進一步確認與實作。

## 8. 正式整合架構（提案）

```mermaid
flowchart TD
    A[使用者正常登入 TronClass] --> B[Chrome Extension 同源取得待辦]
    B --> C[Deadline Radar 匯入預覽頁]
    C --> D{Deadline Radar 已登入?}
    D -->|否| E[登入或提示重新匯入]
    D -->|是| F[確認匯入]
    F --> G[Express Import API]
    G --> H[(MongoDB courses / tasks)]
    H --> I[行事曆與每日 Email 提醒]
```

正式版本建議由網站自身呼叫同源後端 API，而非擴充功能直接寫入資料庫。使用者先確認匯入帳號及內容。未登入時 MVP 可要求先登入再重新匯入，避免在 URL 或持久儲存中保留待辦。每日提醒沿用已匯入資料，不代表每日自動同步 TronClass。

## 9. 資料庫變更提案（需後端確認）

依先前對 backend commit `0f93014` 的分析，courses 使用 name、owner、createAt、updateAt；tasks 使用 title、endTime、course_id（本地 ObjectId）、type、description、owner、createAt、updateAt。owner 來自會員 Session 的 email。此為先前版本基準，合併前須重新核對最新 backend。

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

## 10. Import API 規格提案（未實作）

建議新增 `POST /import/tronclass`（路徑待後端確認），沿用既有 Express Session。前端傳送預覽確認後的資料，不傳送 owner、學校帳密、Cookie 或 Session token。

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

建議回傳（數值為示意）：

```json
{
  "coursesCreated": 1,
  "tasksCreated": 1,
  "tasksUpdated": 0,
  "tasksUnchanged": 0,
  "tasksSkipped": 0
}
```

後端應先驗證整批格式、長度、日期、類型及 ID，再執行寫入；限制 payload 大小及筆數（例如 200 筆，待確認），檢查 Session、CSRF/Origin、所有權，避免直接將任意輸入展開至 MongoDB 查詢。建議 401 未登入、400 格式錯誤、413 超過大小限制；併發或部分失敗須有明確回應。是否使用 transaction 或可重試的逐筆 upsert 需討論。匯入本身不立即寄信，沿用既有提醒排程。

## 11. 團隊待討論事項與分工建議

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
| 提醒 | 匯入後沿用既有每日掃描，不新增背景登入 | 後端 |
| 授權 | 確認校方是否允許此介接、資料使用及擴充功能發布 | 全組 |

上述分工僅為建議，未經組員同意不視為已指派。正式環境不得收集學校帳密、匯出 Cookie 或將個人待辦寫入公開 repo。使用者應能確認匯入內容及刪除本地資料；擴充功能正式版僅授權必要網域，使用 HTTPS，避免在 URL、日誌或長期儲存保留待辦。PoC 的 DOM 傳遞方式需配合正式頁面及登入流程重新驗證。

## 12. 重現方式及後續驗收

## v0.4.0 課程識別資訊

下列端點來自團隊登入後的 DevTools 觀察與局部測試。新版 Extension 的整體流程以 Mock 驗證，尚待實機驗收。所有查詢都在海大 TronClass 分頁同源執行，不讀取或轉交登入憑證。

| 端點 | 已觀察資料及使用方式 |
| --- | --- |
| GET `/api/todos?no-intercept=true` | 從 `todo_list` 篩出 homework，依 course_id 去重查詢，保留所有作業 |
| POST `/api/my-courses` | JSON 查詢 ongoing、recently_started，每頁 10 筆。courses 含 id、name、course_code、subject_code、academic_year_id、semester_id 及 department、grade、klass 的 id/name |
| GET `/api/my-academic-years?fields=id,name,sort,is_active` | academic_years 依 id 取 name |
| GET `/api/my-semesters?` | semesters 依 id 取 real_name，檢查 academic_year_id |
| GET `/api/courses/{course_id}?fields=id,name,subject_code,academic_year,semester,grade,klass` | 團隊已測基本投影。新版另加 `department(id,name)`，此組合及巢狀回應格式尚待實測 |

課程清單、年度及學期並行取得。從第 1 頁開始，找到所需 ID 即停止。防禦性兼容頂層或 pagination 下的 total_pages、page_count、pages、total_count、total、has_more，實際欄位尚待確認。無明確續頁資訊時遇短頁停止，空頁、未增加 ID 或達 50 頁也停止。ongoing 可能漏掉歷年課程，缺漏 ID 各補查一次，最多三個並行。待辦請求上限 10 秒，補充查詢單次最多 4 秒，共用 12 秒預算。

請實機核對跨頁、歷年課程、單課回應是否直接提供物件或包在 course、未知系所及 ID 為 0 的資料。若資訊不足，沿用已取得的作業並要求確認，詳見[課名規則](tronclass-mapping.md)。現有 API 已實作 `POST /import/tronclass`，本分支的預覽頁僅接收資料。

### 兩版預覽頁

原研究使用 PoC v0.2.0 的 `site/import.html` 與 port 5500。自 v0.3.0 起使用 Express 的 `public/import.html`。v0.4.0 的 Render 版與 localhost:3000 版沿用各自的網址及權限，完整步驟見 [PoC README](../poc/tronclass/README.md)。正式環境需另外測試：

- [ ] 未登入 Deadline Radar 時不得寫入資料庫
- [ ] 同一批資料匯入兩次不重複新增
- [ ] 截止時間變更正確更新且不破壞自訂欄位
- [ ] 不同會員資料隔離、偽造 owner 無效
- [ ] 無效日期、未知類型、空資料、超量資料及惡意文字處理
- [ ] 課程建立與待辦關聯正確，批次失敗可安全重試
- [ ] Render 正式網域連動、登入逾期及擴充功能錯誤處理
- [ ] 匯入資料可正常顯示於行事曆及既有提醒流程
- [ ] 校方授權及使用說明確認

## 13. 研究證據與限制

依據：本機瀏覽器 Network/Console 實驗、Node.js 測試輸出、npm 4.1.0 四份核心 JS 原始碼、PoC v0.1.0/v0.2.0 程式及測試者截圖與回報。v0.2.0 網站接收結果依測試者回報，現有截圖顯示擴充功能端預覽。未做完整安全稽核、校方政策查證或正式後端測試。提交 PR 時建議附 PoC 原始碼及去識別化截圖，不提交真實 todos.json、帳密、Cookie、Session ID、node_modules 或 .env。

**最終建議：** 在團隊確認介接授權及整合規格後，採用 Chrome Extension + 網站預覽 + Express 匯入 API，保留手動 JSON 備援；不採用目前已失敗的直接跨域請求，也不將未驗證的第三方代登入納入 MVP。
