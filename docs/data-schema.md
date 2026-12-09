# 資料庫設計（Database Schema）

## 1. 資料庫概述

Deadline Radar 的後端設計使用 MongoDB Atlas 作為雲端資料庫，透過 Node.js 原生 MongoDB Driver 進行資料存取。

資料庫主要負責儲存使用者帳號、個人提醒設定、課程及截止事項，並透過使用者身分驗證與資料關聯，管理不同使用者的學業資料。

> 最後更新：2026/12/09
>
> 設計參考版本：[`feat/backend`（commit `bcfb5da`）](https://github.com/Sianglife/deadline-radar/tree/bcfb5da0dca60c6f44f3580bd618fbdc31190509)
>
> 實作進度基準：[`main`（commit `9b03675`）](https://github.com/Sianglife/deadline-radar/tree/9b036756cf958eaf4ee67c6ac5d35355eed35d48)
>
> 本文件依據上述 backend 版本及 MongoDB Compass 中的實際資料整理，描述後端設計與範例資料規格，不代表相關功能已合入 `main`。`main` 目前仍為 Express 初始骨架，尚未整合業務資料庫、註冊、課程及任務 API；實作進度以 `main` 為準，詳見第 8 節。後續合入時須同步更新本文件的版本與狀態。

### 1.1 使用技術

| 技術 | 用途 |
| --- | --- |
| MongoDB Atlas | 雲端資料庫 |
| MongoDB Driver | 資料庫連線及 CRUD 操作 |
| bcrypt | 使用者密碼雜湊 |
| express-session | 登入狀態管理 |
| connect-mongodb-session | Session 資料儲存 |
| dotenv | 環境變數管理 |

### 1.2 資料庫配置

目前使用三個 Database，分別儲存業務資料、測試資料及登入 Session。

| Database | Collection | 用途 |
| --- | --- | --- |
| `deadline_radar` | `users` | 使用者帳號及個人偏好設定 |
| `deadline_radar` | `courses` | 使用者的課程資料 |
| `deadline_radar` | `tasks` | 作業、考試及截止事項 |
| `deadline_radar_test` | `users` | 測試使用者資料 |
| `deadline_radar_test` | `courses` | 測試課程資料 |
| `deadline_radar_test` | `tasks` | 測試任務資料 |
| `session` | `sessions` | 使用者登入 Session |

資料庫結構如下：

```
MongoDB Atlas
├── deadline_radar
│   ├── users
│   ├── courses
│   └── tasks
├── deadline_radar_test
│   ├── users
│   ├── courses
│   └── tasks
└── session
    └── sessions
```

其中 `sessions` 由 `connect-mongodb-session` 管理，不需手動建立或匯入範例資料。

`deadline_radar_test` 為獨立的業務資料測試環境，使用與 `deadline_radar` 相同的 Collection 及欄位設計，避免測試資料影響既有資料。

後續進行整合測試時，可透過環境變數 `MONGO_DB_NAME` 指定測試資料庫，並確認 Session 及 Email 寄送設定適當隔離。

backend 的刪課流程使用 MongoDB transaction，環境須為支援交易的 replica set 或 sharded cluster，standalone MongoDB 不支援此流程。目前團隊使用的 MongoDB Atlas 部署環境可滿足此要求，本機獨立測試環境也須使用相容配置。

### 1.3 環境變數

| 變數名稱 | 用途 |
| --- | --- |
| `MONGO_URI` | MongoDB 連線字串 |
| `MONGO_DB_NAME` | 業務資料庫名稱 |
| `SESSION_SECRET` | Session 簽章使用的密鑰 |

環境變數設定範例存放於 `.env.sample`，實際設定則存放於本機 `.env`，不得將真實憑證提交至 GitHub。

## 2. Collections 與欄位定義

目前使用原生 MongoDB Driver，尚未採用 Mongoose Models 或 MongoDB Collection Schema Validation。

以下欄位規格依據後端的資料驗證及寫入邏輯整理，並非由 MongoDB 強制執行的 Schema。

### 2.1 users

儲存使用者基本資料、登入資訊及提醒偏好設定。

相關程式：

- `routes/user.js`
- `routes/preference.js`

| 欄位名稱 | 資料型別 | 說明 | 預設值 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 使用者識別碼 | 自動產生 |
| `name` | String | 使用者名稱 | 無 |
| `email` | String | 登入帳號及通知地址 | 無 |
| `passwdHash` | String | 經 bcrypt 雜湊處理的密碼 | 無 |
| `preference` | Number | 提前提醒天數 | 無 |
| `createdAt` | Date | 帳號建立時間 | 建立時的時間 |
| `updateAt` | Date / Null | 最後更新時間 | `null` |

#### 資料限制

- `name` 與 `email` 不可為空字串。
- 註冊時須提供密碼及提醒設定。
- 密碼經 bcrypt 雜湊後儲存於 `passwdHash`，不得儲存明文密碼。
- 註冊時須檢查 Email 是否已存在；server 啟動時建立唯一索引的 backend 設計要求見下方備註。
- `preference` 須為非負安全整數。
- 依團隊功能規劃，`preference` 的單位為天。
- 使用者可修改名稱及提醒設定。
- 使用者註冊後不提供 Email 修改功能，以維持資料歸屬的一致性。

> 設計備註：server 啟動時須在業務資料庫建立 `users.email` 唯一索引，成功後才開始接收請求，避免只靠程式查重而產生併發重複註冊。註冊流程須將重複 Email 或資料庫重複鍵錯誤（`11000`）轉為 HTTP 400，訊息為 `email already exists`。

### 2.2 courses

儲存使用者建立的課程，供任務新增、編輯及分類使用。

相關程式：

- `routes/course.js`

| 欄位名稱 | 資料型別 | 說明 | 預設值 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 課程識別碼 | 自動產生 |
| `name` | String | 課程名稱 | 無 |
| `owner` | String | 所屬使用者的 Email | 由 Session 取得 |
| `createAt` | Date | 課程建立時間 | 建立時的時間 |
| `updateAt` | Date / Null | 最後更新時間 | `null` |

#### 資料限制

- 課程名稱不可為空字串。
- 每筆課程皆須對應至一位使用者。
- `owner` 對應 `users.email`。
- 使用者僅能查詢及管理自己建立的課程。
- 不同使用者可以建立相同名稱的課程。
- 課程與任務透過課程的 `_id` 建立關聯。
- 刪除自己的課程時，會一起刪除該課程及同一使用者的關聯任務，全部完成後才回傳成功；若交易失敗，則取消這次刪除，保留原本資料。

### 2.3 tasks

儲存使用者的截止事項，包括作業、考試、截止時間及相關說明。

相關程式：

- `routes/task.js`

| 欄位名稱 | 資料型別 | 說明 | 預設值 |
| --- | --- | --- | --- |
| `_id` | ObjectId | 任務識別碼 | 自動產生 |
| `title` | String | 任務名稱 | 無 |
| `endTime` | Date | 任務截止時間 | 無 |
| `course_id` | ObjectId | 所屬課程識別碼 | 無 |
| `description` | String | 任務說明 | `""` |
| `type` | String | 任務類型 | 無 |
| `owner` | String | 所屬使用者的 Email | 由 Session 取得 |
| `createAt` | Date | 任務建立時間 | 建立時的時間 |
| `updateAt` | Date / Null | 最後更新時間 | `null` |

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
- `type` 僅接受 `homework` 或 `test`。
- 新增任務時，`description` 為選填欄位，未提供或傳入 `null` 時儲存為空字串，資料庫中仍保留此欄位。
- 修改任務時，省略 `description` 代表保留原值；傳入 `null` 或空字串代表清空為空字串。
- API 的 `endTime` 須符合第 4.2 節的日期輸入驗證規則，通過後以 BSON Date 型別儲存。
- 使用者僅能查詢、修改及刪除自己的任務。

### 2.4 sessions

儲存使用者的登入 Session，由 `express-session` 與 `connect-mongodb-session` 管理。

相關程式：

- `app.js`
- `lib/auth.js`
- `routes/user.js`

登入成功後，後端將使用者的 Email 儲存於 `req.session.userId`，並記錄登入狀態。

後續課程及任務操作皆透過 Session 確認使用者身分及資料歸屬。

Session 文件結構及生命週期由相關套件與應用程式設定管理，不列入業務資料的範例資料集。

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

每筆任務都須對應至存在且屬於同一使用者的課程。刪除課程時，須一併刪除同一使用者的關聯任務，不得留下隸屬於已刪除或不存在課程的任務。

### 3.2 資料關聯圖

```mermaid
erDiagram
    USERS ||--o{ COURSES : owns
    USERS ||--o{ TASKS : owns
    COURSES ||--o{ TASKS : contains

    USERS {
        ObjectId _id PK
        String name
        String email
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

圖中的 FK 表示邏輯上的參照欄位，而非 MongoDB 原生的外鍵約束。

### 3.3 使用者資料歸屬

目前使用 Email 作為課程及任務的資料歸屬識別方式。

```
users.email
    ├── courses.owner
    └── tasks.owner

courses._id
    └── tasks.course_id
```

由於 Email 作為資料關聯的識別依據，系統不提供使用者修改 Email 的功能，以避免既有課程及任務的歸屬失效。

後端應確保 Email 的唯一性，避免不同帳號共用相同的資料歸屬。

唯一索引與註冊錯誤處理方式見第 2.1 節。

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

### 4.3 時間戳記

目前各 Collection 使用的時間戳記欄位如下：

| Collection | 建立時間 | 更新時間 |
| --- | --- | --- |
| `users` | `createdAt` | `updateAt` |
| `courses` | `createAt` | `updateAt` |
| `tasks` | `createAt` | `updateAt` |

新建立的資料，其更新時間預設為 `null`，資料修改後再記錄更新時間。

目前保留後端既有欄位命名，若後續統一命名，須同步調整相關程式及範例資料。

### 4.4 Email 提醒排程（規劃中）

依團隊功能規劃，後端預計每日 08:30 掃描任務，依使用者的 `preference` 設定判斷是否寄送 Email 提醒。

建議排程明確使用 `Asia/Taipei` 時區，避免部署環境的預設時區影響寄送時間。

目前提醒排程及寄送條件尚未實作完成。

## 5. API 與資料庫欄位對應

部分 API 請求欄位與資料庫儲存欄位不同，後端須進行必要的資料轉換。

| 功能 | API 欄位 | 資料庫欄位 | 處理方式 |
| --- | --- | --- | --- |
| 使用者註冊 | `name` | `users.name` | 儲存使用者名稱 |
| 使用者註冊 | `email` | `users.email` | 儲存登入帳號 |
| 使用者註冊 | `password` | `users.passwdHash` | bcrypt 雜湊 |
| 使用者註冊 | `preference` | `users.preference` | 轉換並驗證整數 |
| 新增課程 | `course_name` | `courses.name` | 儲存課程名稱 |
| 新增任務 | `title` | `tasks.title` | 儲存任務名稱 |
| 新增任務 | `course_id` | `tasks.course_id` | String 轉換為 ObjectId |
| 新增／修改任務 | `endTime` | `tasks.endTime` | 依第 4.2 節驗證含秒數與明確時區的字串，再轉換為 Date；修改時省略則保留原值 |
| 新增任務 | `description` | `tasks.description` | 省略或傳入 `null` 時使用空字串 |
| 修改任務 | `description` | `tasks.description` | 省略則保留原值；`null` 或空字串則清空 |
| 新增任務 | `type` | `tasks.type` | 驗證任務類型 |

`owner` 由後端依登入 Session 取得，不應直接信任前端傳入的使用者識別資訊。

本節僅記錄與資料庫欄位相關的轉換方式，完整 API Request、Response 及 HTTP Status Code 由後端 API 文件另行說明。

## 6. 範例資料（Sample Data）

### 6.1 檔案結構

範例資料存放於專案根目錄的 `data/` 資料夾，不放置於 Express 對外提供的 `public/` 目錄。

```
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

範例資料涵蓋以下測試情境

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

測試期間應停用實際 Email 寄送功能，或使用獨立的郵件測試環境。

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
- 不需手動匯入 `sessions`。
- 不得任意刪除或覆蓋共用資料庫中的既有資料。

後端整合測試時，可於測試環境的 `.env` 設定：

```dotenv
MONGO_DB_NAME=deadline_radar_test
```

執行整合測試前，須確認 Session 儲存及 Email 寄送設定，避免影響其他環境。資料庫也須符合第 1.2 節的交易支援要求，僅設定 `MONGO_DB_NAME` 不會讓 standalone MongoDB 支援刪課交易。

## 7. 資料安全與存取控制

### 7.1 存取控制設計

- 使用 bcrypt 雜湊使用者密碼。
- 透過 Session 管理使用者登入狀態。
- 依登入使用者身分限制課程及任務的存取範圍。
- 新增或修改任務時驗證課程歸屬。
- 透過環境變數管理 MongoDB 連線資訊及 Session Secret。
- 使用 `.gitignore` 排除本機 `.env`。

### 7.2 開發注意事項

- 不得提交實際資料庫連線憑證。
- 不得提交 Session Cookie、Token 或真實使用者資料。
- 不應將密碼雜湊回傳至前端。
- API 不應直接向使用者揭露底層資料庫錯誤或伺服器內部資訊。
- 部署時須確認 Session Cookie 與 HTTPS、反向代理的設定。
- 測試資料與正式使用者資料應適當隔離。

上述實作及注意事項仍須透過功能測試與 Code Review 驗證。

## 8. 待確認及改善事項

以下整理待確認的設計要求與後續改善事項。

| 項目 | 目前狀態 | 設計要求／後續建議 |
| --- | --- | --- |
| Email 唯一性 | 尚未實作註冊及 Email 唯一索引 | server 啟動時建立 `users.email` Unique Index，註冊先查重並處理重複鍵錯誤；須驗證唯一索引及重複註冊處理 |
| 課程刪除 | 尚未實作課程刪除 API | 刪除課程及同一使用者的關聯任務須一起完成；若交易失敗，則取消這次刪除，保留原本資料，不得只完成部分刪除 |
| 任務完成狀態 | 尚未實作 | 評估是否新增完成狀態，避免已完成任務持續收到提醒 |
| 時間戳記命名 | 尚未整合相關資料欄位 | 保留 `createdAt`、`createAt` 不同命名；後續若統一，須同步修改程式及範例資料 |
| Collection 驗證 | 尚未整合業務資料驗證 | 採用程式輸入驗證；後續視需求評估 MongoDB Schema Validation |
| Email 提醒 | 尚未實作 | 確認掃描條件、寄送時間及重複寄送處理方式 |
| Seed Script | 尚未實作 | 評估新增自動化資料初始化程式 |

其中 Email 唯一性及課程刪除規則會直接影響資料完整性，驗收時須確認 Email 不重複，以及課程與任務的關聯保持一致。

## 9. TronClass 匯入擴充（規劃中）

為減少使用者手動輸入課程及截止事項的時間，
系統規劃支援 TronClass 資料匯入功能。

目前已完成技術可行性研究、概念驗證（PoC）及資料匯入設計，
建議透過 Chrome Extension 取得使用者已登入的 TronClass 待辦資料。

正式後端及資料庫串接尚未實作。

### 9.1 設計原則

- 沿用既有 `users`、`courses` 及 `tasks` Collections。
- 不另外建立 TronClass 專用 Collection。
- 保留既有 Email 與 ObjectId 資料關聯方式。
- 透過外部識別碼建立課程與任務的對應關係。
- 透過唯一索引及資料更新機制避免重複匯入。
- 截止時間統一以 BSON Date 型別儲存。
- 資料歸屬由後端依登入 Session 判斷。
- 第一版僅支援 `homework` 類型的待辦事項。

### 9.2 預計擴充欄位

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

TronClass 原始識別碼經驗證後統一轉換為 String 儲存，
避免不同資料來源的識別碼型別不一致。

### 9.3 既有資料相容性

- 未設定 `source` 的既有資料視為 `manual`。
- 手動建立的課程及任務不需要外部識別碼。
- 手動建立的任務不需要 `syncedAt`。
- 既有 Sample Data 不需立即進行資料遷移。
- 匯入功能應維持既有 CRUD、行事曆及提醒功能的相容性。

### 9.4 相關設計文件

上述欄位為目前提出的設計規格，尚未實作於正式後端，
須與團隊確認資料庫索引、API 契約及資料更新規則後進行整合。

詳細技術研究及匯入規格請參考：

- [TronClass Research](./tronclass-research.md)
- [TronClass Mapping](./tronclass-mapping.md)
