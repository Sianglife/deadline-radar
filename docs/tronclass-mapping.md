# TronClass 原始資料與內部欄位對應

- 專案：Deadline Radar
- 原始設計日期：2026/12/09
- 狀態：v1.0 已整合，正式環境完整寫入待驗收
- 實作基準：main `b8256ba`；原設計參考 backend `0f93014`、MongoDB Sample Data 與 TronClass API 實測紀錄
- 相關文件：[Data Schema](data-schema.md)、[TronClass Research](tronclass-research.md)、[Import PoC](../poc/tronclass/README.md)

> 本文件源自 PR #8 的設計提案，已依 v1.0 現行實作更新。現行契約見 [Import OpenAPI](openapi/import.yaml)，操作及測試方式見 [README](../README.md#tronclass-extension)。同批相同課程 ID 的名稱衝突整批拒絕。匯入任務仍可修改課程及類型，之後重匯可重建原來源任務。

## Extension v0.4.0 課名規則

下列規則適用於兩版 Extension。現行提醒採倒數與顏色，已取消寄信及每日排程。

- 以 `todos.course_id → courses.id` 對應課程。同批同 ID 取第一個有效的待辦課名，所有作業共用同一結果。課程仍以 owner、source、externalCourseId 識別，不按名稱合併。
- 依 `academic_year_id → academic_years.id` 取得 `name`，依 `semester_id → semesters.id` 取得 `real_name`。不以啟用狀態、截止日或 ID 推測學期。年度或學期 ID 為 0、學期所屬年度矛盾時不用該期間。
- 完整格式為「資料庫系統（115-1 資工3B）」。只將「資訊工程學系」縮為「資工」，其他系所沿用全名。系、年級、班別須齊全才顯示班別。
- 有完整期間但缺班別時用「資料庫系統（115-1）」。無完整期間時依序使用科目代碼、完整系級班別、原名。缺漏時須在 popup 確認覆寫風險。
- 以 200 個 Unicode code points 為上限，先縮短原名。後綴本身過長則降級並提示。截短後同批不同 ID 仍同名時附加來源 ID，例如「資料庫系統（115-1 資工3B #189684）」。跨批無法判斷其他同名課程，重匯可能改變後綴。
- 僅替換 `course_name`。預覽頁取得六欄陣列，API 接受 `{ "items": [...] }`。補查結果不寫入額外欄位。重匯會更新既有課名，確認機制只保護本版操作，不能阻止舊版或其他客戶端覆寫。

## 1. 設計目的與範圍

將 TronClass 待辦資料轉換為 Deadline Radar 既有的 `courses` 與 `tasks` 資料格式，使匯入資料可直接使用行事曆、待辦管理及期限預警功能。

本階段採用 Chrome Extension 取得資料，使用者於網站預覽並確認後，由 Express API 驗證及寫入 MongoDB。手動 JSON 為研究備援方案；v1.0 未提供檔案上傳介面，但可透過既有 API 接收符合契約的 JSON。

- 沿用 `users`、`courses`、`tasks` 三個 Collections，不新增專用 Collection。
- MVP 僅匯入 `homework`，不匯入問卷或未確認的類型。
- 不收集學校帳密、Cookie 或 TronClass Session token。
- 無每日自動同步、Email 通知或寄信排程；現行期限預警使用前端倒數及顏色。

## 2. TronClass 原始資料格式

實測端點：

```http
GET https://tronclass.ntou.edu.tw/api/todos?no-intercept=true
```

回應包含 `todo_list` 陣列。以下為依實測欄位建立的合成範例，非個人真實資料：

```json
{
    "todo_list": [
        {
            "id": 10001,
            "course_id": 20001,
            "course_code": "123456789",
            "course_name": "示範課程",
            "course_type": 1,
            "title": "Exercise 01",
            "end_time": "2026-12-15T15:59:00Z",
            "type": "homework",
            "is_locked": false,
            "is_student": true,
            "prerequisites": []
        }
    ]
}
```

| 原始欄位 | 觀察型別 | 匯入 | 說明 |
| --- | --- | --- | --- |
| `id` | number | 是 | 待辦識別碼 |
| `course_id` | number | 是 | 外部課程識別碼 |
| `course_name` | string | 是 | 課程名稱 |
| `title` | string | 是 | 待辦標題 |
| `end_time` | string | 是 | UTC ISO 8601 截止時間 |
| `type` | string | 是 | 待辦類型 |
| `course_code` | string | 否 | 課程代碼，MVP 不使用 |
| `course_type` | number | 否 | 語意尚未確認 |
| `is_locked` | boolean | 否 | 不據此判斷作業是否完成 |
| `is_student` | boolean | 否 | 不作為本站會員驗證依據 |
| `prerequisites` | array | 否 | MVP 不處理前置條件 |

原始研究實測取得 20 筆待辦，其中 12 筆作業、8 筆問卷。此結果不代表 API 的完整資料範圍或正式契約。

## 3. 既有 Data Model 與調整方式

以下保留既有欄位命名，包括 `users.createdAt` 與其他 Collections 的 `createAt` 差異。來源欄位已實作。完整資料模型（含 `_taskRevision` 及保留的 `notified`）見 [Data Schema](data-schema.md)。

### 3.1 users

不調整既有結構。匯入使用 Deadline Radar 登入 Session 的會員 email 作為 owner，不建立額外 TronClass 帳號關聯。

| 欄位 | 型別 | 用途 |
| --- | --- | --- |
| `_id` | ObjectId | 會員識別碼 |
| `name` | string | 會員名稱 |
| `email` | string | 會員 email、既有 owner 關聯依據 |
| `passwdHash` | string | 本站密碼雜湊 |
| `preference` | number | 既有提醒設定 |
| `createdAt` | Date | 建立時間 |
| `updateAt` | Date / null | 更新時間 |

### 3.2 courses

| 欄位 | 型別 | 狀態 | 說明 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 既有 | 本地課程 ID |
| `name` | string | 既有 | 課程名稱 |
| `owner` | string | 既有 | 會員 email |
| `createAt` | Date | 既有 | 建立時間 |
| `updateAt` | Date / null | 既有 | 更新時間 |
| `source` | string | 新增 | `manual` 或 `tronclass` |
| `externalCourseId` | string | 新增 | TronClass 課程 ID，僅匯入課程需要 |

### 3.3 tasks

| 欄位 | 型別 | 狀態 | 說明 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 既有 | 本地待辦 ID |
| `title` | string | 既有 | 待辦標題 |
| `endTime` | Date | 既有 | 截止時間 |
| `course_id` | ObjectId | 既有 | 對應本地 `courses._id` |
| `type` | string | 既有 | `homework` 或 `test` |
| `description` | string | 既有 | 使用者自訂描述 |
| `owner` | string | 既有 | 會員 email |
| `createAt` | Date | 既有 | 建立時間 |
| `updateAt` | Date / null | 既有 | 內容更新時間 |
| `source` | string | 新增 | `manual` 或 `tronclass` |
| `externalId` | string | 新增 | TronClass 待辦 ID，僅匯入待辦需要 |
| `syncedAt` | Date | 新增 | 最後成功匯入時間 |

既有缺少 `source` 的資料視為 `manual`，不要求立即遷移。現行手動新建資料省略 `source`、外部識別欄位及 `syncedAt`。正式 CRUD 不允許一般編輯請求任意修改來源識別欄位。

## 4. 欄位映射規則

### 4.1 課程

| TronClass | Deadline Radar (`courses`) | 轉換規則 |
| --- | --- | --- |
| 無 | `_id` | MongoDB 產生 ObjectId |
| `course_name` | `name` | 去除首尾空白、不得為空 |
| `course_id` | `externalCourseId` | 驗證正整數後轉為字串 |
| 無 | `source` | 固定 `tronclass` |
| 無 | `owner` | 從伺服器登入 Session 取得 |
| 無 | `createAt` | 首次建立時由伺服器產生 |
| 無 | `updateAt` | 首次建立為 null；內容更新時設定 |

### 4.2 待辦

| TronClass | Deadline Radar (`tasks`) | 轉換規則 |
| --- | --- | --- |
| 無 | `_id` | MongoDB 產生 ObjectId |
| `id` | `externalId` | 驗證正整數後轉為字串 |
| `title` | `title` | 去除首尾空白、不得為空 |
| `end_time` | `endTime` | 驗證有效 ISO 8601 時間後轉為 BSON Date |
| `course_id` | `course_id` | 查詢或建立對應本地課程，取得其 ObjectId |
| `type` | `type` | MVP 僅接受 `homework` |
| 無 | `description` | 首次建立為空字串，重匯時保留 |
| 無 | `source` | 固定 `tronclass` |
| 無 | `owner` | 從伺服器登入 Session 取得 |
| 無 | `createAt` | 首次建立時由伺服器產生 |
| 無 | `updateAt` | 首次建立為 null；內容變更時設定 |
| 無 | `syncedAt` | 每次成功處理該筆匯入時更新 |

### 4.3 資料類型與時間

| TronClass type | 本地 type | 處理方式 |
| --- | --- | --- |
| `homework` | `homework` | 匯入 |
| `questionnaire` | 無 | 略過 |
| 其他 | 未確認 | 略過，不推定為 `test` |

`2026-12-15T15:59:00Z` 儲存為 BSON Date，畫面以 `Asia/Taipei` 顯示為 `2026/12/15 23:59`。不可先加八小時再以 UTC 儲存。無截止時間或無效日期的作業不匯入，回報驗證錯誤，不自行補上日期。

## 5. 轉換後資料範例

以下使用 MongoDB Extended JSON 表示 BSON 型別；不是前端 API 傳輸格式。所有 ID、email 與時間均為示意。

### courses

```json
{
    "_id": { "$oid": "dec202600000000000000101" },
    "name": "示範課程",
    "owner": "demo1@example.com",
    "source": "tronclass",
    "externalCourseId": "20001",
    "createAt": { "$date": "2026-12-09T08:00:00Z" },
    "updateAt": null
}
```

### tasks

```json
{
    "_id": { "$oid": "dec202600000000000000201" },
    "title": "Exercise 01",
    "endTime": { "$date": "2026-12-15T15:59:00Z" },
    "course_id": { "$oid": "dec202600000000000000101" },
    "type": "homework",
    "description": "",
    "owner": "demo1@example.com",
    "source": "tronclass",
    "externalId": "10001",
    "createAt": { "$date": "2026-12-09T08:00:00Z" },
    "updateAt": null,
    "syncedAt": { "$date": "2026-12-09T08:00:00Z" }
}
```

### 資料關聯

```mermaid
flowchart LR
    A[TronClass course_id: 20001] --> B[courses.externalCourseId: 20001]
    B --> C[courses._id: ObjectId]
    C --> D[tasks.course_id: ObjectId]
    E[TronClass id: 10001] --> F[tasks.externalId: 10001]
    G[users.email] --> H[courses.owner]
    G --> I[tasks.owner]
```

## 6. 匯入流程

```mermaid
flowchart TD
    A[Extension 取得待辦資料] --> B[網站預覽與確認帳號及資料]
    B --> C{Deadline Radar 已登入?}
    C -->|否| D[新分頁登入後回原預覽重查]
    D --> C
    C -->|是並確認帳號| E[POST /import/tronclass]
    E --> F[驗證 Session、Origin、帳號及批次]
    F --> G{資料有效?}
    G -->|否| H[回傳驗證錯誤]
    G -->|是| I[篩選支援類型及批次去重]
    I --> J[依外部課程 ID 查詢或建立課程]
    J --> K[取得本地課程 ObjectId]
    K --> L[依待辦唯一鍵新增或更新]
    L --> M[回傳匯入結果]
    M --> N[顯示結果，可關閉或返回行事曆]
```

## 7. 去重與更新策略

### 7.1 唯一識別規則

- 課程：`owner + source + externalCourseId`。
- 待辦：`owner + source + course_id + type + externalId`。
- 不使用名稱或標題判斷重複；外部 ID 的全域唯一性尚未確認，因此使用保守複合鍵。
- 同名手動課程不自動合併；MVP 暫不提供手動課程配對。
- 同一批資料若含相同識別鍵且內容相同，僅處理一次；若內容互相矛盾，整批回傳 400，不任意選擇版本。

### 7.2 MongoDB Index

以下索引已由 `lib/tronclass-import.js` 實作，伺服器啟動時建立，失敗時停止啟動。程式碼範例用於說明索引定義。

```javascript
db.courses.createIndex(
    { owner: 1, source: 1, externalCourseId: 1 },
    {
        unique: true,
        partialFilterExpression: {
            source: "tronclass",
            externalCourseId: { $type: "string" }
        }
    }
);

db.tasks.createIndex(
    { owner: 1, source: 1, course_id: 1, type: 1, externalId: 1 },
    {
        unique: true,
        partialFilterExpression: {
            source: "tronclass",
            externalId: { $type: "string" }
        }
    }
);
```

寫入使用 atomic upsert（搭配 `$setOnInsert` 與 `$set` 或等效原子更新），並處理併發 duplicate key 後的重新查詢／重試。不得只依賴先查詢再新增的流程。索引不取代欄位驗證及所有權檢查。

### 7.3 更新規則

| 情境 | 現行處理方式 |
| --- | --- |
| 首次匯入 | 自動建立不存在的課程及作業 |
| 相同資料再次匯入 | 不新增重複資料，更新 `syncedAt` |
| TronClass 標題或截止時間變更 | 更新 `title`、`endTime`、`updateAt`、`syncedAt` |
| 課程名稱變更 | 更新對應課程名稱及 `updateAt` |
| 使用者修改 description | 保留，不被匯入覆蓋 |
| 使用者修改匯入的標題或截止時間 | 再次匯入以來源為準，預覽頁提示覆寫規則 |
| 待辦從 TronClass 清單消失 | 不自動刪除本地資料 |
| 使用者刪除本地匯入作業 | 再次匯入仍存在的來源作業時重新建立 |
| 使用者刪除本地課程 | 後端以 Transaction 同步刪除關聯待辦；再次匯入可重建 |

`updateAt` 只在內容變更時更新；`syncedAt` 更新本身不計為內容變更。匯入不等同雙向同步，不回寫 TronClass。上述覆寫及刪除規則已實作；截止時間延後時仍將保留欄位 `notified` 設為 false，目前無寄信功能。

## 8. Import API Contract（現行）

### 8.1 Request

```http
POST /import/tronclass
Content-Type: application/json
```

使用既有 Deadline Radar Session 及 Origin 驗證，前端僅傳送六個必要欄位。預覽頁另外附上 `X-Expected-User-Email`，後端與 Session 帳號比對，不符回傳 409；其他 API 客戶端可省略此 Header。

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

### 8.2 Response

HTTP 200，以下為示意：

```json
{
    "coursesCreated": 1,
    "tasksCreated": 1,
    "tasksUpdated": 0,
    "tasksUnchanged": 0,
    "tasksSkipped": 0
}
```

計數以實際新增的課程及去重後的待辦為準；`tasksSkipped` 計入不支援類型及批次內相同的重複項目。僅 `syncedAt` 更新仍計為 `tasksUnchanged`。空陣列回傳全零，不寫入資料庫。

### 8.3 驗證與錯誤處理

- `items` 必須為陣列，上限 200 筆及 256 KiB。
- `id`、`course_id` 必須為正的 JavaScript safe integer；轉字串後儲存。
- `course_name`、`title` 必須為非空字串，現行上限分別為 200、300 個 Unicode code points。
- `end_time` 必須為含秒及明確時區的有效 ISO 8601 日期時間，最多三位小數秒，不接受首尾空白或模糊的本地時間。
- 不支援類型略過；支援類型的欄位驗證失敗則整批拒絕，寫入前完成驗證。
- 不信任前端提供的 owner、MongoDB ID 或時間戳；僅白名單欄位可參與資料轉換，不直接展開任意物件到 MongoDB 查詢。
- 驗證 Session、CSRF/Origin，所有查詢與寫入均限制在目前會員。

| HTTP Status | 情境 |
| --- | --- |
| 200 | 匯入成功或無需變更 |
| 400 | JSON 或欄位格式錯誤、批次內容衝突 |
| 401 | 未登入或 Session 過期 |
| 403 | Origin 驗證失敗 |
| 409 | 預期帳號與 Session 不符，整批不寫入 |
| 413 | 超過筆數或 payload 大小限制 |
| 415 | 不支援的字元集或 Content-Encoding |
| 500 | 資料庫或其他非預期錯誤 |

欄位驗證錯誤範例（實際訊息依 OpenAPI）：

```json
{
    "error": "INVALID_ITEM",
    "message": "invalid end_time",
    "itemIndex": 0,
    "field": "end_time"
}
```

現行整批先驗證，每筆課程與任務共用 Transaction，逐筆提交，重複鍵最多三次嘗試。中途失敗回傳 500 及 `partialImportPossible: true`，可能已有前面項目寫入，使用者可手動重試整批。錯誤回應不暴露內部堆疊或連線資訊。

## 9. 前端及既有功能整合

- 匯入預覽顯示目前 Deadline Radar 帳號、課程、標題及台灣時間；使用者確認後才送出 API。
- 未登入時開啟新分頁登入，返回原預覽後重新檢查登入；待辦不放入 URL 或持久儲存。
- 使用 `textContent` 或等效安全文字渲染，不將來源標題直接插入 HTML。
- 匯入完成後顯示新增課程及新增、更新、未變更、略過任務筆數，可關閉視窗或返回行事曆；進入日曆或任務頁時讀取 API 資料。
- 匯入作業沿用 `tasks.endTime` 與 `users.preference` 的前端期限預警；Email 寄信及每日掃描已取消。
- Render 與 localhost 版各自授權對應的預覽網站，兩版均使用 activeTab 及 scripting。
- 來源標記代表使用者透過匯入流程提供的資料，不代表伺服器已向 TronClass 驗證其真實性。

## 10. 正式環境完整驗收條件

以下核取方塊專指正式環境端到端驗收。v1.0 本機測試共 261 項、260 通過、1 跳過，文件測試 11 通過；兩版 Extension 已有預覽交接人工紀錄，真實 MongoDB 歷史測試見 [Data Schema](data-schema.md)。本次未重跑真實 MongoDB，以下不據此勾選。

- [ ] 首次匯入可建立課程及待辦，`tasks.course_id` 正確指向本地 ObjectId。
- [ ] 同一批資料重匯不重複新增，併發匯入亦不產生重複鍵。
- [ ] 截止時間變更正確更新，description 保留。
- [ ] 同名手動課程不被自動合併或覆蓋。
- [ ] 不同會員匯入相同外部 ID 時資料互相隔離。
- [ ] 問卷及未知類型略過；無效日期、錯誤 ID、超量資料正確拒絕。
- [ ] 未登入、偽造 owner、跨站請求無法寫入他人資料。
- [ ] 資料庫中途失敗後可安全重試。
- [ ] 待辦從來源消失不會自動刪除本地資料。
- [ ] 匯入資料可正常顯示於行事曆並進入任務期限預警。
- [ ] 正式部署網域、登入過期及 Extension 連動測試通過。

## 11. 團隊確認事項與限制

匯入方式、欄位映射、去重、更新及 API 契約已合入 v1.0。以下保留原提案中的整合關注項目，正式部署與授權仍須確認：

| 項目 | 需確認內容 |
| --- | --- |
| 後端相容性 | 核對最新 backend 欄位、Session、CRUD、索引與路由 |
| API 契約 | 確認路徑、限制、回傳格式及部分失敗策略 |
| 使用者編輯 | 確認來源欄位覆寫、課程刪除及重新匯入規則 |
| 前端介面 | 確認預覽頁、登入流程、結果提示及正式部署網址 |
| 授權 | 確認校方介接、資料使用及擴充功能發布是否允許 |

原提案基準為 `0f93014` 與 Sample Data，現已對照 v1.0 的 `routes/import.js`、`lib/tronclass-import.js`、OpenAPI 與 [Data Schema](data-schema.md)。

正式匯入 API、去重索引及預覽頁均已實作並有自動化測試。正式環境完整寫入尚待驗收，外部 ID 唯一性範圍、TronClass API 完整類型與校方授權仍待確認。
