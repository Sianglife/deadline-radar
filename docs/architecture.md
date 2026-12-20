# Deadline Radar 系統架構

## 1. 系統概述

Deadline Radar 將課程、作業與考試整理成日曆及任務清單，透過倒數、到期與逾期文字及顏色提供期限預警，並利用 Chrome Extension 擷取 TronClass 待辦作業。

本文以 `origin/main@b8256ba`（v1.0）為基準，包含前端 API 串接、Extension v0.4.0、正式匯入頁及日曆任務顯示。

## 2. 系統整體架構

```mermaid
flowchart LR
    subgraph External["外部平台"]
        TC["海大 TronClass"]
    end
    subgraph Browser["使用者瀏覽器"]
        EXT["Chrome Extension"]
        WEB["Deadline Radar 網頁與預覽頁"]
    end
    subgraph Render["Render 應用伺服器"]
        PROXY["HTTPS 反向代理"]
        EXP["Express"]
        SESSION["Session Middleware"]
        REST["REST API 與路由驗證"]
    end
    subgraph Data["MongoDB Atlas"]
        DB[("users、courses、tasks")]
        STORE[("session.sessions")]
    end
    EXT -->|在 TronClass 分頁同源查詢| TC
    EXT -->|預覽資料| WEB
    WEB <-->|HTTPS| PROXY
    PROXY <-->|HTTP| EXP
    EXP -->|靜態資源| WEB
    EXP --> SESSION
    SESSION --> REST
    SESSION <--> STORE
    REST <--> DB
```

Express 同時提供靜態頁面與 REST API。Session Middleware 管理登入狀態，受保護的路由另行檢查身分及資料歸屬；註冊、登入等公開 API 不要求事先登入。日曆、任務、設定及匯入頁均透過 API 取得或更新使用者的資料。

## 3. 前端模組

| 模組 | 目前 main 的行為 |
| --- | --- |
| `index.html`、`calendar.js` | 向 `/user` 確認帳號，再從 `/task/` 取得任務，依台灣日期顯示在月曆 |
| `login.html`、`signup.html` | 表單驗證、註冊及登入 API 串接 |
| `tasks.html`、`tasks.js` | 課程與任務 API 串接、任務 CRUD、排序及依個人偏好顯示期限預警 |
| `settings.html`、`settings.js` | 查詢會員資料、修改名稱與預警天數、課程 CRUD |
| `task-time.js` | 共用日期轉換及台灣時間顯示 |
| `import.html`、`import.js` | 接收作業陣列、預覽、確認登入帳號、送出 Import API 及顯示結果 |

相關整合已透過 PR #20（帳號、設定及課程）、#22（任務及課程）、#23（Extension v0.4.0）、#24（正式匯入頁）及 #26（日曆任務顯示）合入 main。

## 4. 後端模組

| 檔案 | 職責 |
| --- | --- |
| `app.js`、`bin/www` | Express、靜態資源、Session、錯誤處理、服務啟停及資料庫初始化 |
| `routes/user.js`、`routes/preference.js` | 帳號、登入登出、使用者資料及偏好 |
| `routes/course.js`、`routes/task.js` | 課程及任務 CRUD、歸屬驗證及關聯資料更新 |
| `routes/import.js`、`lib/tronclass-import.js` | 匯入請求驗證、識別鍵及資料更新 |
| `lib/auth.js`、`lib/request-origin.js` | 登入狀態及受信任請求來源檢查 |
| `lib/db.js`、`lib/session-store.js` | 應用資料連線與 MongoDB Session Store |
| `docs/index.js`、`docs/openapi/` | 組合 OpenAPI 並在 `/docs/` 提供 Swagger UI |

完整 API 規格見 [OpenAPI 原始文件](openapi/) 及 [Swagger UI](https://deadline-radar-ls0q.onrender.com/docs/)；README 提供端點摘要。

## 5. 資料庫設計

```mermaid
erDiagram
    USERS ||--o{ COURSES : owns
    USERS ||--o{ TASKS : owns
    COURSES ||--o{ TASKS : contains
    USERS {
        ObjectId _id PK
        string email UK
        string name
        string passwdHash
        number preference
    }
    COURSES {
        ObjectId _id PK
        string owner
        string name
        string source
        string externalCourseId
    }
    TASKS {
        ObjectId _id PK
        string owner
        ObjectId course_id
        string title
        date endTime
        string type
        string description
        string source
        string externalId
        date syncedAt
    }
```

上圖為核心 Collection 的邏輯關聯，省略部分欄位及索引。`owner` 對應 `users.email`，`tasks.course_id` 對應 `courses._id`。這些關聯由應用程式驗證，並非 MongoDB 原生 Foreign Key Constraint。

截止時間以 BSON Date 儲存 UTC 時間點，網頁使用台灣時間顯示與編輯。來源欄位依匯入情境填寫，完整欄位及索引見[資料庫設計](data-schema.md)。

Session 由 connect-mongo 存於獨立的 `session.sessions`，MongoDB TTL 索引依 `expires` 清理過期資料。

## 6. TronClass 資料匯入流程

```mermaid
flowchart TD
    A["使用者在 TronClass 正常登入"] --> B["Extension 在同源分頁擷取待辦"]
    B --> C["篩選 homework"]
    C --> D{"有待匯入作業？"}
    D -->|否| Z["顯示無作業，結束"]
    D -->|是| E["查詢課程清單、學年度及學期"]
    E --> F["依課程 ID 補查缺漏"]
    F --> G["按來源課程 ID 統一組合課名"]
    G --> H{"課程識別資訊完整？"}
    H -->|完整| I["組成六欄位 Payload"]
    H -->|有缺漏| J["顯示覆寫風險並等待確認"]
    J -->|確認| I
    J -->|放棄傳送| U["結束匯入，保留原有資料"]
    I --> K["等待目標預覽頁並傳遞資料"]
    K --> L["預覽頁接收並顯示資料"]
    L --> Q{"確認登入帳號及預覽內容"}
    Q -->|未登入| R["開啟登入頁，回預覽重新檢查"]
    R --> Q
    Q -->|確認匯入| M["POST /import/tronclass"]
    M --> N{"Session、Origin、帳號及資料驗證"}
    N -->|未通過| S["保留預覽並提示錯誤"]
    N -->|通過| O["依來源識別鍵新增或更新"]
    O --> P[("MongoDB")]
    P --> T["行事曆、任務清單及期限預警"]
```

### 資料擷取與名稱組合

Extension 讀取 `/api/todos?no-intercept=true`，僅保留 `homework`。v0.4.0 依 `course_id` 查詢課程資料，再依學年度、學期及系級班別組合名稱，例如「資料庫系統（115-1 資工3B）」。資訊缺漏時保留已取得的作業並使用可取得的識別資訊降級顯示，提示重匯可能覆蓋課名。

完整查詢與命名規則見[研究紀錄](tronclass-research.md)及[資料對應](tronclass-mapping.md)。

### 預覽資料交接

Payload 只包含 `id`、`course_id`、`course_name`、`title`、`end_time`、`type`。Extension 確認目標 origin 與路徑，等待頁面就緒後寫入 `#payload` 並觸發 `input`。等待上限為 60 秒，期間須保持 popup 開啟。

### 後端匯入

已實作的 Import API 接受 `{ "items": [...] }`，將 `end_time` 轉為本地資料模型的 `endTime`。非空字串且非 `homework` 的類型會略過並計入 `tasksSkipped`；必要欄位不合法或批次資料衝突時拒絕整批。

課程依 `owner`、`source`、`externalCourseId` 識別；任務依 `owner`、`source`、`course_id`、`type`、`externalId` 識別。課名用於顯示，不作為去重依據。重匯可更新來源名稱、標題及截止時間，並保留使用者描述。整批資料先完成驗證，每筆匯入作業的課程與任務共用同一個 Transaction，並逐筆提交；因此單筆交易具原子性，但整批匯入不保證全部成功或全部回滾。批次中途失敗可能已有前面項目寫入，可核對後重試。

預覽頁先以 `/user` 取得登入帳號，送出前再次核對，並在請求附上 `X-Expected-User-Email`。後端與 Session 帳號比對，不符回傳 `409`，整批不寫入。未登入或帳號切換時保留預覽供使用者重新確認，避免誤匯入其他帳號。Import API 至 MongoDB 的端到端寫入及 Render 部署環境完整匯入已完成人工驗收。

## 7. 身分驗證、安全與資料一致性

- **帳號及 Session：** 使用 bcrypt 雜湊密碼，登入後更新 Session ID。Cookie 使用 `HttpOnly`、`SameSite=Lax`，正式環境設為 `Secure`。
- **帳號核對：** 課程查詢／修改／刪除、任務 CRUD 及 Import API 接受選填 `X-Expected-User-Email`；新增課程及修改個人設定要求 Body 的 `expected_user_email`。不符時回傳 `409`。資料歸屬仍由 Session 決定。
- **資料隔離：** 受保護路由檢查 Session，依使用者歸屬查詢及修改資料；新增或移動任務時驗證目標課程歸屬。
- **來源與輸入驗證：** 登入、登出及匯入檢查 `Origin`，僅在缺少時取 `Referer` 的 origin。伺服器驗證 ID、欄位型別、截止日期及匯入大小。
- **外部資料處理：** Extension 與預覽頁使用 `textContent` 顯示外部文字。TronClass 登入留在原網站，匯入 Payload 不包含學校帳密或 Session 憑證。
- **Transaction 與索引：** 新增任務、移動任務、刪課及匯入使用 Transaction 協調關聯資料。Email 唯一索引限制帳號重複；TronClass partial unique indexes 與 upsert 依來源識別欄位去重，保留同名手動課程。

上述為現有實作與測試所涵蓋的安全設計，不代表已通過完整資安稽核。

## 8. 部署架構

Render 在代理端終止 HTTPS，再透過 HTTP 轉送至 Express。正式環境使用 `NODE_ENV=production`、實際對外 HTTPS `APP_ORIGIN` 及 `trust proxy=1`，使 Express 能依受信任代理的 `X-Forwarded-Proto` 判斷 HTTPS 並設定 Secure Cookie。若更換部署平台，須重新評估代理信任範圍。

Express 等待主要 MongoDB 連線、Email 唯一索引、TronClass partial unique indexes 及 Session Store 連線與 TTL 索引就緒後才開始接收流量。初始化失敗則停止啟動；關閉服務時先停止接收 HTTP 請求，再釋放兩組 MongoDB Client。

本機環境使用相同的伺服器初始化流程、專用開發資料庫及 `http://localhost:3000`。安裝與環境變數見[專案 README](../README.md)。

## 9. 設計限制與驗證範圍

| 項目 | 限制或驗證狀態 |
| --- | --- |
| TronClass 資料範圍 | 限待辦 API 回傳的作業；TronClass 未提供已確認的公開 API 契約，跨頁格式、歷年課程及單課補查回應可能因來源資料而異。 |
| 課名更新 | 重匯可更新同一來源課程名稱；新版提供缺漏確認，但其他客戶端仍可能覆寫。批次內撞名才追加來源 ID，後綴可能隨匯入組合變動。 |
| Render 首次載入 | 實測首次跳轉可能等待較久，甚至須待網站載入後重新操作；推測與 Cold Start 有關，尚未確認原因。 |
| 期限預警 | 已取消 Email 通知與每日掃描。現行警示以倒數及顏色為主；`notified` 為保留欄位，後端仍維護其狀態，但不代表會發送通知。 |
| 匯入驗收 | Render 與 localhost 已完成預覽交接實測；Import API 至 MongoDB 的端到端寫入及 Render 部署環境完整匯入已完成人工驗收。 |
| 測試範圍 | v1.0 本機測試共 261 項、260 通過、0 失敗、1 跳過；文件測試 11 通過。真實 MongoDB 整合測試於 2026/12/14 通過，另行記錄。 |
