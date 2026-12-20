# 資料庫設計（Database Schema）

## 1. 資料庫概述

Deadline Radar 的後端使用 MongoDB Atlas 作為雲端資料庫，透過 Node.js 原生 MongoDB Driver 進行資料存取。

資料庫主要負責儲存使用者帳號、個人提醒設定、課程及截止事項，並透過使用者身分驗證與資料關聯，管理不同使用者的學業資料。

> 最後更新：2026/12/20
>
> 實作基準：[`main`（commit `b8256ba`，v1.0）](https://github.com/Sianglife/deadline-radar/tree/b8256ba)；早期後端設計參考 `3c1b708`。
>
> 原資料設計與 TronClass PoC 參考版本：[`main`（commit `13e5f8a`）](https://github.com/Sianglife/deadline-radar/tree/13e5f8a)，僅作為設計來源，不代表目前主分支版本。
>
> 本文件依據既有資料庫設計、MongoDB Compass 範例資料及最新 main 的程式與測試整理。基本 API、Email 唯一索引、Transaction、登入安全改善及 TronClass Import API 均已合入 main。匯入擴充欄位見第 9 節。
>
> 本文的「已實作／已完成」指 main 已有對應程式碼；測試結果另行標示。v1.0 已完成團隊預定功能測試及人工驗收，包含 Import API 至 MongoDB 及 Render 正式環境的完整匯入。實作狀態與測試紀錄詳見第 8 節。

### 1.1 使用技術

| 技術 | 用途 |
| --- | --- |
| MongoDB Atlas | 雲端資料庫 |
| MongoDB Driver | 資料庫連線及 CRUD 操作 |
| bcrypt | 使用者密碼雜湊 |
| express-session | 登入狀態管理 |
| connect-mongo | Session 資料儲存，保留既有 Session 文件格式 |
| dotenv | 環境變數管理 |

### 1.2 資料庫配置

業務資料與應用程式 Session 使用以下 Database；`deadline_radar_test` 保留作手動範例資料環境，自動整合測試則另建隨機命名的隔離資料庫。

| Database | Collection | 用途 |
| --- | --- | --- |
| `deadline_radar` | `users` | 使用者帳號及個人偏好設定 |
| `deadline_radar` | `courses` | 使用者的課程資料 |
| `deadline_radar` | `tasks` | 作業、考試及截止事項 |
| `deadline_radar_test` | `users` | 手動範例使用者資料 |
| `deadline_radar_test` | `courses` | 手動範例課程資料 |
| `deadline_radar_test` | `tasks` | 手動範例任務資料 |
| `session` | `sessions` | 使用者登入 Session |
| `drt_<32 位十六進位 UUID>` | `users`、`courses`、`tasks`、`sessions` | 自動整合測試使用，結束後刪除 |

資料庫結構如下：

```text
MongoDB Atlas
├── deadline_radar
│   ├── users
│   ├── courses
│   └── tasks
├── deadline_radar_test
│   ├── users
│   ├── courses
│   └── tasks
├── drt_<32 位十六進位 UUID>（自動整合測試）
│   ├── users
│   ├── courses
│   ├── tasks
│   └── sessions
└── session
    └── sessions
```

其中 `sessions` 由 `connect-mongo` 管理，不需手動建立或匯入範例資料。應用程式啟動時會等待 Session Store 連線及 `expires` TTL 索引建立完成。

`deadline_radar_test` 可作為手動匯入 Sample Data 的業務資料環境，使用與 `deadline_radar` 相同的 Collection 及欄位設計。

自動整合測試使用 `TEST_MONGO_URI`，不讀取 `.env`，也不使用應用程式的 `MONGO_URI` 或 `MONGO_DB_NAME`。測試自行建立 `drt_<32 位十六進位 UUID>` 資料庫（共 36 bytes，符合 Atlas 免費叢集的 38 bytes 上限），並將 Session Store 導向同一隔離資料庫，結束後刪除；未設定 `TEST_MONGO_URI` 時會跳過。

若手動啟動應用程式並以 `MONGO_DB_NAME=deadline_radar_test` 使用範例資料，Session 仍固定存於該 `MONGO_URI` 的 `session.sessions`；僅切換業務資料庫名稱不代表 Session 已隔離。

backend 目前於以下操作使用 MongoDB Transaction：

- 刪除課程及其關聯任務。
- 新增任務。
- 修改任務所屬課程。

新增任務及變更任務所屬課程時，後端在 Transaction 內更新目標課程的 `_taskRevision`，使任務寫入與刪課 Transaction 能透過寫入衝突機制協調，避免併發操作造成孤立任務。

環境須為支援 Transaction 的 replica set 或 sharded cluster，standalone MongoDB 不支援上述流程。MongoDB Atlas 可提供相容架構，本機測試環境亦須使用相容配置。真實 Transaction 的歷史驗收紀錄見第 8.1 節，正式匯入部署已完成端到端驗收。

### 1.3 環境變數

| 變數名稱 | 用途 |
| --- | --- |
| `MONGO_URI` | MongoDB 連線字串 |
| `MONGO_DB_NAME` | 業務資料庫名稱 |
| `TEST_MONGO_URI` | 自動整合測試專用連線字串，不透過 `.env` 載入 |
| `SESSION_SECRET` | Session 簽章使用的密鑰 |
| `APP_ORIGIN` | 合法網站 Origin，供請求來源驗證使用 |
| `ALLOW_ORIGIN_LOCAL` | 僅為 `true` 時額外允許 `http://localhost:3000`；`false` 或未設定時維持原本來源檢查 |
| `NODE_ENV` | 執行環境設定，影響 Session Cookie 等行為 |
| `PORT` | HTTP Server 監聽連接埠，部署時由平台提供或設定 |

環境變數設定範例存放於 `.env.sample`，實際設定則存放於本機 `.env` 或部署平台的環境變數設定，不得將真實憑證提交至 GitHub。

正式部署時，`APP_ORIGIN` 須與網站實際 Origin 一致，不包含額外 URL 路徑。production 已設定 Express `trust proxy=1`，用於 Render 終止 HTTPS 後的代理轉送。HTTPS 代理登入發出 Secure Cookie、本機 HTTP 登入及 production HTTP 不發 Cookie 的自動測試已通過；Render 部署的功能驗收已完成。若更換部署環境，須重新確認可信代理範圍。

## 2. Collections 與欄位定義

目前使用原生 MongoDB Driver，尚未採用 Mongoose Models 或 MongoDB Collection Schema Validation。

以下欄位規格依據後端的資料驗證及寫入邏輯整理，並非由 MongoDB 強制執行的完整 Schema；唯一索引則由資料庫執行約束。

### 2.1 users

儲存使用者基本資料、登入資訊及提醒偏好設定。

相關程式：

- `routes/user.js`
- `routes/preference.js`
- `bin/www`

| 欄位名稱 | 資料型別 | 說明 | 預設值 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 使用者識別碼 | 自動產生 |
| `name` | String | 使用者名稱 | 無 |
| `email` | String | 登入帳號及資料歸屬識別 | 無 |
| `passwdHash` | String | 經 bcrypt 雜湊處理的密碼 | 無 |
| `preference` | Number | 提前提醒天數 | 無 |
| `createdAt` | Date | 帳號建立時間 | 建立時的時間 |
| `updateAt` | Date / Null | 最後更新時間 | `null` |

#### 資料限制

- `name` 與 `email` 不可為空字串。
- 註冊時須提供密碼及提醒設定。
- 密碼經 bcrypt 雜湊後儲存於 `passwdHash`，不得儲存明文密碼。
- 註冊及登入時，密碼的 UTF-8 編碼長度不得超過 72 bytes。
- 註冊時檢查 Email 是否已存在，並透過唯一索引防止相同 Email 字串重複建立。
- Email 會移除前後空白、不轉換大小寫，並於註冊及登入檢查基本格式（帳號、@ 與含點號的合法網域標籤）。僅做格式驗證，不檢查信箱是否存在，不寄送帳號驗證信；帳號驗證信不列入後續計畫。
- `preference` 須為 0 到 7 之間的整數。
- 依團隊功能規劃，`preference` 的單位為天。
- 使用者可修改名稱及提醒設定。
- 使用者註冊後不提供 Email 修改功能，以維持資料歸屬的一致性。

> 實作備註：backend 於 Server 啟動時建立 `users.email` 唯一索引，成功後才開始接收請求。註冊流程將重複 Email 或資料庫重複鍵錯誤（`11000`）轉為 HTTP 400，訊息為 `email already exists`。
>
> 此機制已合入 main，2026/12/14 作者確認當時的真實併發註冊測試通過。現行 Email 保留大小寫；如未來調整正規化政策，須同步考量登入查詢、唯一索引及 `owner` 資料關聯。

### 2.2 courses

儲存使用者建立的課程，供任務新增、編輯及分類使用。

相關程式：

- `routes/course.js`
- `routes/task.js`

| 欄位名稱 | 資料型別 | 說明 | 預設值 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 課程識別碼 | 自動產生 |
| `name` | String | 課程名稱 | 無 |
| `owner` | String | 所屬使用者的 Email | 由 Session 取得 |
| `createAt` | Date | 課程建立時間 | 建立時的時間 |
| `updateAt` | Date / Null | 最後更新時間 | `null` |
| `source` | String（選填） | 匯入來源；TronClass 課程為 `tronclass`，缺少時視為手動建立 | 省略 |
| `externalCourseId` | String（選填） | TronClass 外部課程 ID，僅匯入課程使用 | 省略 |
| `_taskRevision` | Number | 協調課程刪除與任務寫入 Transaction 的內部欄位 | 初始可省略 |

#### 資料限制

- 課程名稱不可為空字串。
- 每筆課程皆須對應至一位使用者。
- `owner` 對應 `users.email`。
- 使用者僅能查詢及管理自己建立的課程。
- 不同使用者可以建立相同名稱的課程。
- 課程與任務透過課程的 `_id` 建立關聯。
- 刪除自己的課程時，在同一 Transaction 內刪除該課程及同一使用者的關聯任務，提交後才回傳成功；Transaction 失敗則 rollback。
- `_taskRevision` 為後端內部 Transaction 控制欄位，不是任務數量，也不屬於使用者可編輯的課程資料。
- 新增任務或變更任務所屬課程時，後端於 Transaction 內更新目標課程的 `_taskRevision`。
- `_taskRevision` 不透過一般課程 API 回傳至前端。
- 既有課程文件及 Sample Data 可省略 `_taskRevision`，無須為此遷移資料。

### 2.3 tasks

儲存使用者的截止事項，包括作業、考試、截止時間及相關說明。

相關程式：

- `routes/task.js`
- `lib/deadline.js`

| 欄位名稱 | 資料型別 | 說明 | 預設值 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 任務識別碼 | 自動產生 |
| `title` | String | 任務名稱 | 無 |
| `endTime` | Date | 任務截止時間 | 無 |
| `course_id` | ObjectId | 所屬課程識別碼 | 無 |
| `description` | String | 任務說明 | `""` |
| `type` | String | 任務類型 | 無 |
| `owner` | String | 所屬使用者的 Email | 由 Session 取得 |
| `notified` | Boolean（選填，保留） | 原通知狀態欄位，詳見第 4.4 節 | 可省略 |
| `createAt` | Date | 任務建立時間 | 建立時的時間 |
| `updateAt` | Date / Null | 最後更新時間 | `null` |
| `source` | String（選填） | 匯入來源，缺少時視為手動建立 | 省略 |
| `externalId` | String（選填） | TronClass 待辦 ID，僅匯入任務使用 | 省略 |
| `syncedAt` | Date（選填） | 最近一次成功處理匯入的時間 | 省略 |

#### 任務類型

目前後端支援以下兩種任務類型：

| 值 | 說明 |
| --- | --- |
| `homework` | 作業 |
| `test` | 考試 |

#### 資料限制

- 任務名稱不可為空字串。
- 每筆任務皆須對應至一位使用者及一門課程。
- `owner` 對應 `users.email`。
- `course_id` 對應 `courses._id`。
- 任務所屬課程必須屬於同一位使用者。
- 新增或變更任務所屬課程時，後端須驗證課程是否存在及其資料歸屬。
- 新增任務及變更任務所屬課程時，課程驗證、目標課程 `_taskRevision` 更新及任務寫入於同一 Transaction 完成；Transaction 失敗不得保留部分寫入結果。
- `type` 僅接受 `homework` 或 `test`。
- 新增任務時，`description` 為選填欄位，未提供或傳入 `null` 時儲存為空字串，資料庫中仍保留此欄位。
- 修改任務時，省略 `description` 代表保留原值；傳入 `null` 或空字串代表清空為空字串。
- API 的 `endTime` 須符合第 4.2 節的日期輸入驗證規則，通過後以 BSON Date 型別儲存。
- 使用者僅能查詢、修改及刪除自己的任務。

### 2.4 sessions

儲存使用者的登入 Session，由 `express-session` 與 `connect-mongo` 管理。

相關程式：

- `app.js`
- `lib/auth.js`
- `lib/session-store.js`
- `lib/request-origin.js`
- `routes/user.js`
- `bin/www`

登入成功後，後端將使用者的 Email 儲存於 `req.session.userId`，並記錄登入狀態。

後續課程及任務操作皆透過 Session 確認使用者身分及資料歸屬。

Session 文件結構及生命週期由相關套件與應用程式設定管理，不列入業務資料的範例資料集。`connect-mongo` 使用 `stringify: false`，保留既有 `{ _id, session: Object, expires: Date }` 結構；`expires` 建立 `expireAfterSeconds: 0` 的 TTL 索引。

#### Session 生命週期

- Server 等待業務資料庫及 Session Store 初始化完成後才開始接收 HTTP 請求。
- 帳密驗證成功後，先等待 `req.session.regenerate()` 成功，再設定 `userId` 與 `isLogin`，並等待 Session 儲存完成才回應成功。
- 帳密錯誤時維持未登入狀態，不重新產生 Session；Session 更新或儲存失敗時回傳 HTTP 500，不發出登入 Cookie。
- 登入及登出皆驗證請求來源；優先比對 `Origin`，僅在缺少時使用 `Referer` 的 origin，詳細規則由 OpenAPI parameters 說明。
- 登出使用 POST API 並驗證請求來源，銷毀伺服器端 Session 後清除對應 Cookie。
- Server 關閉時停止接收新的 HTTP 請求，並關閉業務資料庫及 Session Store 連線。

上述機制已完成，隔離測試涵蓋 Session ID 更新、舊 Cookie 失效、失敗重試及連線初始化與關閉流程。真實資料庫及部署驗收仍見第 8.1 節；失效帳號的 Session 撤銷策略尚未實作。

## 3. 資料關聯（Data Relationships）

### 3.1 關聯說明

系統透過 Email 及 ObjectId 建立 Collections 之間的參照關係。

| 來源欄位 | 參照欄位 | 關聯 |
| --- | --- | --- |
| `users.email` | `courses.owner` | One-to-Many（1:N） |
| `users.email` | `tasks.owner` | One-to-Many（1:N） |
| `courses._id` | `tasks.course_id` | One-to-Many（1:N） |

- 一位使用者可以擁有多門課程。
- 一位使用者可以擁有多筆任務。
- 一門課程可以包含多筆任務。
- 每筆課程及任務僅屬於一位使用者。
- 每筆任務須對應至一門課程。

每筆任務都須對應至存在且屬於同一使用者的課程。刪除課程時，須一併刪除同一使用者的關聯任務，不得留下隸屬於已刪除或不存在課程的任務。Transaction 協調機制見第 1.2 節。

### 3.2 資料關聯圖

```mermaid
erDiagram
    USERS ||--o{ COURSES : owns
    USERS ||--o{ TASKS : owns
    COURSES ||--o{ TASKS : contains

    USERS {
        ObjectId _id PK
        String name
        String email UK
        String passwdHash
        Number preference
        Date createdAt
        Date updateAt
    }

    COURSES {
        ObjectId _id PK
        String name
        String owner FK
        Date createAt
        Date updateAt
        Number _taskRevision
    }

    TASKS {
        ObjectId _id PK
        String title
        Date endTime
        ObjectId course_id FK
        String description
        String type
        String owner FK
        Date createAt
        Date updateAt
    }
```

MongoDB 不會自動強制執行關聯式資料庫的外鍵約束，因此資料歸屬及參照完整性須由後端程式負責驗證。

圖中的 PK 表示主要識別碼，UK 表示唯一索引欄位，FK 表示邏輯上的參照欄位，而非 MongoDB 原生的外鍵約束。`_taskRevision` 為內部 Transaction 控制欄位，不改變原有資料關聯。

### 3.3 使用者資料歸屬

目前使用 Email 作為課程及任務的資料歸屬識別方式。

```text
users.email
    ├── courses.owner
    └── tasks.owner

courses._id
    └── tasks.course_id
```

由於 Email 作為資料關聯的識別依據，系統不提供使用者修改 Email 的功能，以避免既有課程及任務的歸屬失效。

後端應確保 Email 的唯一性，避免不同帳號共用相同的資料歸屬。唯一索引與註冊錯誤處理方式見第 2.1 節。

## 4. 日期與時間處理

### 4.1 日期儲存

系統使用 BSON Date 型別儲存以下時間資訊：

- 任務截止時間。
- 資料建立時間。
- 資料更新時間。

MongoDB 的 BSON Date 以 UTC 時間為基準儲存，前端顯示時再轉換為對應時區。

例如：

| 時區 | 時間 |
| --- | --- |
| Asia/Taipei（UTC+8） | 2026-12-08 23:59:00 |
| UTC（UTC+0） | 2026-12-08T15:59:00.000Z |

### 4.2 API 日期格式

依 backend API 的日期輸入驗證機制，新增或修改任務時，傳入的 `endTime` 字串須符合以下必要條件：

- 日期與時間須使用 `YYYY-MM-DDTHH:mm:ss`，不可省略秒數。
- 須以 `Z` 或 `±HH:mm` 明確指定時區，避免依執行環境的預設時區解讀。
- 小數秒可省略；若提供，僅接受一至三位。
- 須為有效日曆日期及時間，例如不可使用 2 月 30 日。

有效範例：`2026-12-14T23:59:00+08:00`、`2026-12-14T15:59:00.000Z`。僅有日期、缺少秒數或未指定時區的字串，即使 JavaScript 可解析，也不符合此 API 契約，須回傳 HTTP 400。

驗證通過後轉換為 Date 型別寫入 MongoDB，API 回傳時以 UTC 日期字串表示。第 6 節 sample JSON 中的 `{ "$date": "..." }` 是 MongoDB Extended JSON 匯入格式，不是 API 請求的 `endTime` 格式。

前端使用 `datetime-local` 時，須先依選定的顯示時區轉換成符合上述契約的字串，不可直接傳送未指定時區的欄位值。

### 4.3 時間戳記

目前各 Collection 使用的時間戳記欄位如下：

| Collection | 建立時間 | 更新時間 |
| --- | --- | --- |
| `users` | `createdAt` | `updateAt` |
| `courses` | `createAt` | `updateAt` |
| `tasks` | `createAt` | `updateAt` |

新建立的資料，其更新時間預設為 `null`，資料修改後再記錄更新時間。

目前保留後端既有欄位命名，若後續統一命名，須同步調整相關程式及範例資料。

### 4.4 期限預警與 Email 排程（原規劃，已取消）

原先規劃每日 08:30 掃描任務及寄送 Email，團隊已取消此功能；目前以 `users.preference`（0–7 天）及前端倒數、顏色與逾期提示提供預警。日曆依台灣日期顯示資料庫任務。

`tasks.notified` 為選填保留欄位（Boolean）。新建手動及匯入任務可省略；重匯使截止時間延後時，後端仍將其設為 `false`。目前沒有寄信排程或通知發送。

## 5. API 與資料庫欄位對應

部分 API 請求欄位與資料庫儲存欄位不同，後端須進行必要的資料轉換。

| 功能 | API 欄位 | 資料庫欄位 | 處理方式 |
| --- | --- | --- | --- |
| 使用者註冊 | `name` | `users.name` | 儲存使用者名稱 |
| 使用者註冊 | `email` | `users.email` | 儲存登入帳號 |
| 使用者註冊 | `password` | `users.passwdHash` | bcrypt 雜湊 |
| 使用者註冊 | `preference` | `users.preference` | 轉換並驗證 0 到 7 之間的整數 |
| 修改名稱 | `new_name` | `users.name` | 更新使用者名稱 |
| 修改提醒設定 | `new_countdown` | `users.preference` | 驗證 0 到 7 之間的整數 |
| 新增／修改課程 | `course_name` | `courses.name` | 儲存課程名稱 |
| 新增／修改任務 | `title` | `tasks.title` | 儲存任務名稱 |
| 新增／修改任務 | `course_id` | `tasks.course_id` | String 轉換為 ObjectId，驗證課程歸屬 |
| 新增／修改任務 | `endTime` | `tasks.endTime` | 依第 4.2 節驗證含秒數與明確時區的字串，再轉換為 Date；修改時省略則保留原值 |
| 新增任務 | `description` | `tasks.description` | 省略或傳入 `null` 時使用空字串 |
| 修改任務 | `description` | `tasks.description` | 省略則保留原值；`null` 或空字串則清空 |
| 新增／修改任務 | `type` | `tasks.type` | 驗證任務類型 |

`owner` 由後端依登入 Session 取得，不應直接信任前端傳入的使用者識別資訊。`_taskRevision` 由後端內部維護，不作為前端輸入欄位。

新增課程或修改名稱、預警設定時，須傳入 `GET /user` 回傳的 `userData.email` 作為 Body 的 `expected_user_email`，缺漏或比對失敗時回傳 `409`。課程查詢／修改／刪除、任務 CRUD 及匯入接受選填 Header `X-Expected-User-Email`，提供但與 Session 不符時回傳 `409`。這些欄位僅用於帳號核對，owner 仍以 Session 為準。

本節僅記錄與資料庫欄位相關的轉換方式，完整 API Request、Response 及 HTTP Status Code 由 `docs/openapi/` 維護，現行共 15 個端點。

部署環境提供以下 API 文件：

- [Swagger UI](https://deadline-radar-ls0q.onrender.com/docs/)
- [OpenAPI JSON](https://deadline-radar-ls0q.onrender.com/docs/openapi.json)

前端串接時應以對應 backend 版本的 API 契約為準。公開文件可達不代表部署版本與所有 API 行為均已驗證。

## 6. 範例資料（Sample Data）

### 6.1 檔案結構

範例資料存放於專案根目錄的 `data/` 資料夾，不放置於 Express 對外提供的 `public/` 目錄。

```text
data/
├── users.json
├── courses.json
└── tasks.json
```

| 檔案 | 資料筆數 | 用途 |
| --- | ---: | --- |
| `users.json` | 3 | 使用者帳號及不同提醒設定 |
| `courses.json` | 9 | 不同使用者的課程資料 |
| `tasks.json` | 18 | 作業、考試及不同截止時間的任務 |
| 合計 | 30 | 完整範例資料集 |

### 6.2 資料格式

範例資料採用 MongoDB Extended JSON 格式，以保留 ObjectId 及 Date 等 BSON 資料型別。

ObjectId 格式：

```json
{
    "_id": {
        "$oid": "675400000000000000000001"
    }
}
```

Date 格式：

```json
{
    "endTime": {
        "$date": "2026-12-08T15:59:00.000Z"
    }
}
```

上述格式可供 MongoDB Compass 匯入使用，不可直接當作 API 請求的日期或課程識別碼欄位；API 接收的字串格式與轉換方式見第 4.2 節及第 5 節。

若後續透過 Node.js Seed Script 讀取資料，須使用支援 Extended JSON 的解析方式，或將相關欄位轉換為正確的 ObjectId 與 Date 型別。

### 6.3 測試情境

範例資料涵蓋以下測試情境：

- 不同使用者及其資料隔離。
- 不同使用者擁有相同名稱的課程。
- 課程與任務之間的資料關聯。
- 作業及考試兩種任務類型。
- 已逾期、當日截止、即將截止及尚未截止的任務。
- 同一天有多筆截止事項。
- 有任務說明及無任務說明的資料。
- 不同的提前提醒天數。
- 提醒天數為零的情境。

### 6.4 資料使用注意事項

- 所有範例資料皆使用合成資料。
- 不得包含真實使用者帳號、學校帳密或個人資訊。
- 不得直接匯出既有使用者的密碼雜湊或 Session 資料。
- 匯入前須確認使用者 Email、課程 ObjectId 及任務參照欄位一致。
- 範例資料應優先使用開發或測試資料庫。
- 不得任意覆蓋或刪除共用資料庫中的既有資料。
- 固定日期的範例資料可能隨時間變成逾期任務，測試前可依需求調整截止時間。

目前尚未建立自動化 Seed Script，後續可依開發及部署需求補充。

### 6.5 測試帳號

範例資料提供三組測試帳號，供後續登入、資料隔離及提醒功能測試使用。

| Email | 提前提醒天數 | 課程數量 | 任務數量 |
| --- | ---: | ---: | ---: |
| `demo1@example.com` | 3 | 3 | 6 |
| `demo2@example.com` | 7 | 3 | 6 |
| `demo3@example.com` | 0 | 3 | 6 |

統一測試密碼：`DemoRadar2026!`

`users.json` 中的 `passwdHash` 已透過 bcrypt 進行雜湊處理。

上述帳號及密碼皆為公開的合成測試資料，僅供開發環境使用，不得作為正式環境的登入帳號。

目前無 Email 寄送功能；測試應使用獨立開發資料庫。

### 6.6 資料匯入方式

可透過 MongoDB Compass 將範例資料匯入 `deadline_radar_test`。

1. 連線至 MongoDB Atlas。
2. 選擇或建立 `deadline_radar_test` 資料庫。
3. 確認已建立 `users`、`courses` 及 `tasks` Collections。
4. 進入 `users`，透過 `ADD DATA` → `Import JSON or CSV file` 匯入 `data/users.json`。
5. 依序將 `data/courses.json` 及 `data/tasks.json` 匯入對應的 Collections。
6. 確認資料筆數、BSON 型別及 Collections 之間的參照關聯。

預期匯入結果：

| Collection | Documents |
| --- | ---: |
| `users` | 3 |
| `courses` | 9 |
| `tasks` | 18 |

注意事項：

- 匯入操作為新增資料，不會自動覆蓋既有文件。
- 範例資料使用固定 ObjectId，重複匯入可能發生 Duplicate Key Error。
- 已建立 Email 唯一索引的資料庫亦會拒絕相同 Email 字串的重複資料。
- 不需手動匯入 `sessions`。
- 不得任意刪除或覆蓋共用資料庫中的既有資料。

手動啟動後端並使用上述匯入的範例資料時，可於獨立開發環境的 `.env` 設定：

```dotenv
MONGO_DB_NAME=deadline_radar_test
```

此設定僅切換業務資料庫；Session 仍存於同一 `MONGO_URI` 的 `session.sessions`，須另行確認環境隔離。

`npm run test:integration` 不讀取這份 `.env`，也不使用上述手動匯入的固定資料庫。請透過執行環境提供專用的 `TEST_MONGO_URI`，由測試自行建立資料與隨機命名的資料庫，結束後刪除；未設定時會跳過。原規劃 Email 提醒功能已取消。

資料庫須符合第 1.2 節的 Transaction 支援要求。僅設定 `MONGO_DB_NAME` 不會使 standalone MongoDB 支援新增任務、變更任務所屬課程及刪除課程所需的 Transaction 機制。

既有 Sample Data 可省略 `_taskRevision`，由後端於相關 Transaction 操作中維護。依本輪 Code Review 的唯讀資料檢查，既有 30 筆範例資料的 Email 唯一性及參照關聯符合目前模型；此結果不等同 API 整合測試通過。

## 7. 資料安全與存取控制

### 7.1 存取控制設計

- 使用 bcrypt 雜湊使用者密碼，並驗證 72-byte 密碼長度限制。
- 透過 Session 管理使用者登入狀態。
- 依登入使用者身分限制課程及任務的存取範圍。
- 新增或修改任務時驗證課程歸屬。
- 透過 Email 唯一索引及重複鍵錯誤處理，防止相同 Email 字串重複註冊。
- 透過 MongoDB Transaction 維持課程與任務的參照完整性。
- 帳密驗證成功後重新產生 Session ID，再設定並儲存登入狀態，避免沿用登入前的 Session ID。
- 帳號不存在及密碼錯誤均回傳 HTTP 403，訊息為 `login failed`。
- 登入時驗證請求來源，來源檢查失敗不查詢帳號或建立登入 Session。
- 登出時驗證請求來源、銷毀 Session 並清除 Cookie。
- Session Cookie 使用 HttpOnly、SameSite=Lax，正式環境啟用 Secure。
- 伺服器錯誤使用固定回應，避免直接揭露底層資料庫錯誤。
- 透過環境變數管理 MongoDB 連線資訊及 Session Secret。
- 使用 `.gitignore` 排除本機 `.env`。

### 7.2 開發注意事項

- 不得提交實際資料庫連線憑證。
- 不得提交 Session Cookie、Token 或真實使用者資料。
- 不應將密碼雜湊回傳至前端。
- API 不應直接向使用者揭露底層資料庫錯誤或伺服器內部資訊。
- 部署時須確認 Session Cookie 與 HTTPS、反向代理的設定。
- 測試資料與正式使用者資料應適當隔離。
- Session ID 更新已完成；後續修改登入流程時須維持先更新、再寫入登入狀態的順序。
- 若管理操作刪除或重置帳號，須考量同步撤銷其 Session，避免失效帳號繼續操作資料。
- 登入失敗回應已統一；此項不代表註冊回應或登入耗時等其他帳號枚舉管道均已消除。

上述已實作流程的隔離測試結果見第 8.1 節，真實資料庫與部署行為仍須另行驗收。

## 8. 實作成果及後續改善

以下依 main commit `b8256ba` 整理目前實作進度及後續改善事項，隔離測試與真實資料庫、部署驗收分開記錄。

| 項目 | 目前狀態 | 補充說明 |
| --- | --- | --- |
| Email 唯一性 | 已實作唯一索引及重複鍵處理，隔離及真實資料庫整合測試通過 | 2026/12/14 作者確認真實唯一索引與併發註冊驗證通過 |
| Email 格式與大小寫 | 已實作基本格式驗證，保留原大小寫 | 僅做格式驗證，不寄送帳號驗證信 |
| 課程級聯刪除 | 已實作 Transaction，隔離及真實資料庫整合測試通過 | 2026/12/14 作者確認真實 Transaction、關聯任務刪除及 rollback 驗證通過 |
| 任務寫入 Transaction | 已實作，隔離及真實資料庫整合測試通過 | 2026/12/14 作者確認真實新增任務、變更課程與刪課的併發操作驗證通過 |
| `_taskRevision` | 已實作 | 維持內部欄位用途，既有資料無須遷移 |
| 任務完成狀態 | 尚未實作 | 評估是否新增完成狀態，供介面區分已完成與未完成任務 |
| 時間戳記命名 | 已實作，命名尚未統一 | 保留既有命名；若統一須同步修改程式及範例資料 |
| Collection 驗證 | 已有程式輸入驗證 | 尚未使用 MongoDB Schema Validation，後續視需求評估 |
| Session Store 生命週期 | 已完成，隔離及真實資料庫整合測試通過 | 真實 Session 資料相容性、登入登出及 TTL 索引已驗證；部署環境採用相同的連線初始化及關閉流程 |
| Session ID 更新 | 已完成，隔離測試通過 | 已涵蓋新 Cookie 登入、舊 Cookie 失效、錯誤帳密不更新及更新／儲存失敗重試 |
| Session Cookie 部署設定 | 程式與代理測試已完成 | production 已設 trust proxy=1；Render 功能驗收已完成 |
| 失效帳號 Session | 待改善 | 確認帳號重置或刪除後的 Session 撤銷策略 |
| 登入失敗回應 | 已完成，隔離測試通過 | 帳號不存在及密碼錯誤均為 403 login failed |
| API 文件 | 已完成 15 個端點的 Swagger / OpenAPI，文件測試通過 | 已補充來源驗證及帳號核對參數；後續修改須同步契約 |
| Email 提醒及每日排程 | 原規劃，已取消 | 現行使用網頁倒數與顏色預警 |
| Seed Script | 尚未實作 | 評估新增自動化資料初始化程式 |
| TronClass 匯入 | Import API、唯一索引、Extension v0.4.0 及正式預覽頁均已合併 | 正式環境完整寫入已完成人工驗收 |

### 8.1 資料庫及部署驗收項目

歷史紀錄：2026/12/10 於早期 backend 參考版本 `3c1b708` 執行 `npm test`：152 項通過、0 項失敗、1 項 MongoDB 整合測試跳過。當時未提供 `TEST_MONGO_URI`，沒有連線真實資料庫或操作部署環境。

歷史真實資料庫驗證（2026/12/14）：作者確認 MongoDB replica-set 整合測試已全數通過，涵蓋真實索引、Transaction、資料隔離、Session 資料相容性、登入登出及 TronClass 併發匯入與重試。


已通過的隔離測試包含輸入驗證、日期處理、跨帳號權限、Transaction 替身的 rollback 與併發情境、真實 HTTP／MemoryStore 的登入登出與 Session ID 更新、HTTPS 代理 Cookie，以及啟停流程。最新本機測試紀錄（組員提供）：`npm test` 共 261 項，260 通過、0 失敗、1 跳過；`npm run docs:check` 共 11 項通過。跳過真實 MongoDB replica-set 整合測試，本次未重新執行。

以下核取方塊專指真實資料庫或部署環境驗收，隔離測試通過不視為這些項目完成。須於獨立測試環境執行，不得直接修改正式資料庫進行測試。

- [x] 驗證相同 Email 的併發註冊不會建立重複帳號。
- [x] 驗證不同使用者之間的資料隔離。
- [x] 驗證刪除課程時會一併刪除相關任務。
- [x] 驗證 Transaction 失敗時能正確 rollback。
- [x] 驗證新增任務與刪除課程的併發操作。
- [x] 驗證變更任務所屬課程與刪除課程的併發操作。
- [x] 驗證登入、Session 儲存及登出流程。
- [ ] 驗證登入後 Session ID 更新及登出後舊 Cookie 失效。
- [ ] 驗證 Render 部署環境中的 Session Cookie 行為。
- [ ] 驗證業務資料庫及 Session Store 的初始化與關閉流程。

真實資料庫整合測試涵蓋相同 Email 的併發註冊、跨使用者隔離、課程級聯刪除、Transaction rollback、任務新增／換課與刪課競爭、登入、Session 儲存及登出。Session ID 更新、舊 Cookie 失效、代理環境 Cookie 與伺服器啟停另有本機自動化測試。v1.0 預定功能測試及 Render 人工驗收已完成，後續資料庫測試仍須使用獨立環境。

backend 已提供相關自動化測試及 API 文件檢查指令：

```bash
npm test
npm run docs:check
npm run test:integration
```

整合測試須透過 `TEST_MONGO_URI` 指向支援 MongoDB Transaction 的獨立測試環境；此指令會建立並刪除隨機命名的測試資料庫。它不會讀取 `.env`，未設定時跳過。

真實 MongoDB Transaction 及 Session 資料相容性已通過整合測試，Render 匯入端到端流程已完成人工驗收。

## 9. TronClass 匯入擴充（已實作）

為減少使用者手動輸入課程及截止事項的時間，系統支援 TronClass 待辦作業匯入。

目前已完成技術可行性研究、概念驗證（PoC）及資料匯入設計，透過 Chrome Extension 取得使用者已登入的 TronClass 待辦資料。

main 已整合 `POST /import/tronclass`、資料驗證、課程／任務 upsert、來源欄位及正式匯入頁。Extension v0.4.0 仍傳送六欄位 Payload，僅補充課名。2026/12/14 作者確認當時的真實資料庫整合測試通過；Import API 至 MongoDB 的端到端寫入及 Render 部署環境完整匯入已完成人工驗收。

### 9.1 設計原則

- 沿用既有 `users`、`courses` 及 `tasks` Collections。
- 不另外建立 TronClass 專用 Collection。
- 保留既有 Email 與 ObjectId 資料關聯方式。
- 透過外部識別碼建立課程與任務的對應關係。
- 透過唯一索引及資料更新機制避免重複匯入。
- 截止時間統一以 BSON Date 型別儲存。
- 資料歸屬由後端依登入 Session 判斷。
- 第一版僅支援 `homework` 類型的待辦事項。

### 9.2 已擴充欄位

| Collection | 欄位名稱 | 資料型別 | 用途 |
| --- | --- | --- | --- |
| `courses` | `source` | String | 課程資料來源 |
| `courses` | `externalCourseId` | String | 外部課程識別碼 |
| `tasks` | `source` | String | 任務資料來源 |
| `tasks` | `externalId` | String | 外部任務識別碼 |
| `tasks` | `syncedAt` | Date | 最後成功匯入時間 |

資料來源區分為：

| 值 | 說明 |
| --- | --- |
| `manual` | 使用者手動新增 |
| `tronclass` | 由 TronClass 匯入 |

TronClass 原始識別碼經驗證後統一轉換為 String 儲存，避免不同資料來源的識別碼型別不一致。

### 9.3 既有資料相容性

- 未設定 `source` 的既有資料視為 `manual`。
- 手動建立的課程及任務不需要外部識別碼。
- 手動建立的任務不需要 `syncedAt`。
- 既有 Sample Data 不需立即進行資料遷移。
- 匯入功能應維持既有 CRUD、行事曆及提醒功能的相容性。

### 9.4 與既有 Transaction 機制的相容性

正式 TronClass Import API 須維持既有課程及任務的參照完整性。

- 匯入任務時須確認目標課程存在，且屬於目前登入使用者。
- 匯入流程須與既有 `_taskRevision` 及課程刪除 Transaction 機制相容。
- 外部識別碼及唯一索引須能防止重複匯入及併發匯入造成的重複資料。
- 匯入時須明確定義 Transaction 的使用範圍及失敗處理方式。
- 已匯入任務仍允許修改所屬課程或任務類型；依團隊確認，修改後重匯可重新建立原來源任務，不自動移回或合併已編輯任務。
- 刪除已匯入的課程或任務後，重新匯入可能再次建立相關資料，須於操作介面提供適當說明。

本次實作每筆課程及任務共用一個 Transaction，並在課程上遞增 `_taskRevision` 以協調刪課。整批先驗證，之後逐筆提交；中途失敗可能保留先前提交的項目，可重試整批。重複鍵錯誤在原 Transaction 結束後，以新 Transaction 重試，最多三次嘗試。

Server 啟動時建立 PR #8 的兩個 partial unique indexes：課程為 `owner + source + externalCourseId`，任務為 `owner + source + course_id + type + externalId`，partial filter 限制 `source: 'tronclass'` 且對應外部 ID 型別為 String；建立失敗會阻止啟動，不自動清除重複資料。

每批限制 200 筆及 256 KiB，名稱與標題去除首尾空白後最多 200、300 個 Unicode 字元。同批相同課程 ID 的名稱不一致或任務識別鍵內容矛盾，整批回傳 400，不寫入資料庫。重匯時更新來源名稱、標題與截止時間，保留 description；沒有內容變更時只更新 syncedAt，不更新 updateAt。

### 9.5 相關設計文件

現行 API 契約及錯誤回應見 [Import OpenAPI](./openapi/import.yaml)；手動驗證方式見 [README](../README.md#tronclass-import-api)。隔離測試不等同真實 MongoDB 或部署驗收。

詳細技術研究及匯入規格請參考：

- [TronClass Research](./tronclass-research.md)
- [TronClass Mapping](./tronclass-mapping.md)
