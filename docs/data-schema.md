# 資料庫設計（Database Schema）

## 1. 資料庫概述

Deadline Radar 的後端使用 MongoDB Atlas 作為雲端資料庫，透過 Node.js 原生 MongoDB Driver 進行資料存取。

資料庫主要負責儲存使用者帳號、個人提醒設定、課程及截止事項，並透過使用者身分驗證與資料關聯，管理不同使用者的學業資料。

> 最後更新：2026/12/10
>
> 後端實作參考版本：[`feat/backend`（commit `3c1b708`）](https://github.com/Sianglife/deadline-radar/tree/3c1b708)
>
> 原資料設計與 TronClass PoC 參考版本：[`main`（commit `13e5f8a`）](https://github.com/Sianglife/deadline-radar/tree/13e5f8a)，僅作為設計來源，不代表目前主分支版本。
>
> 本文件依據既有資料庫設計、MongoDB Compass 範例資料及上述 backend 版本的程式與測試整理。基本後端 API、Email 唯一索引、課程與任務的 Transaction 機制及登入安全改善已實作。TronClass 已有研究、匯入設計及 PoC，正式匯入 API 尚未實作。
>
> 本文的「已實作／已完成」指 backend 參考版本已有對應程式碼；測試結果另行標示，不代表已合入主分支或通過真實資料庫及部署驗收。實作進度與待驗收事項詳見第 8 節。

> Email 提醒以 [issue #10](https://github.com/Sianglife/deadline-radar/issues/10) 的確認規則為基礎，排程依本次更正採臺灣時間 **08:30**。目前 `feat/mail` 以拉入的 backend commit `bbc5d231f8a7fba160ced7322802920f20104b6d` 為基礎，完成資料庫初始化、日期與任務查詢，以及批次快照、全域限制、寄送權與結果儲存介面。實際信件產生器、Resend 呼叫、內部 API 與 workflow 尚待後續步驟實作。

### 1.1 使用技術

| 技術 | 用途 |
| --- | --- |
| MongoDB Atlas | 雲端資料庫 |
| MongoDB Driver | 資料庫連線及 CRUD 操作 |
| bcrypt | 使用者密碼雜湊 |
| express-session | 登入狀態管理 |
| connect-mongo | Session 資料儲存，保留既有 Session 文件格式 |
| dotenv | 環境變數管理 |
| Resend SDK | 已加入依賴，供後續任務提醒寄送使用 |

### 1.2 資料庫配置

業務資料與應用程式 Session 使用以下 Database；`deadline_radar_test` 保留作手動範例資料環境，自動整合測試則另建隨機命名的隔離資料庫。

| Database | Collection | 用途 |
| --- | --- | --- |
| `deadline_radar` | `users` | 使用者帳號及個人偏好設定 |
| `deadline_radar` | `courses` | 使用者的課程資料 |
| `deadline_radar` | `tasks` | 作業、考試及截止事項 |
| `deadline_radar` | `notify-history` | 提醒批次、信件快照、執行權與寄送／忽略紀錄 |
| `deadline_radar_test` | `users` | 手動範例使用者資料 |
| `deadline_radar_test` | `courses` | 手動範例課程資料 |
| `deadline_radar_test` | `tasks` | 手動範例任務資料 |
| `deadline_radar_test` | `notify-history` | 使用此資料庫啟動時，由索引初始化建立 |
| `session` | `sessions` | 使用者登入 Session |
| `deadline_radar_test_<隨機識別碼>` | `users`、`courses`、`tasks`、`sessions`、`notify-history` | 自動整合測試使用，結束後清理 collection 與資料 |

資料庫結構如下：

```text
MongoDB Atlas
├── deadline_radar
│   ├── users
│   ├── courses
│   ├── tasks
│   └── notify-history
├── deadline_radar_test
│   ├── users
│   ├── courses
│   ├── tasks
│   └── notify-history
├── deadline_radar_test_<隨機識別碼>（自動整合測試）
│   ├── users
│   ├── courses
│   ├── tasks
│   ├── sessions
│   └── notify-history
└── session
    └── sessions
```

其中 `sessions` 由 `connect-mongo` 管理，不需手動建立或匯入範例資料。應用程式啟動時會等待 Session Store 連線及 `expires` TTL 索引建立完成。

`deadline_radar_test` 可作為手動匯入 Sample Data 的業務資料環境，使用與 `deadline_radar` 相同的 Collection 及欄位設計。

自動整合測試使用 `TEST_MONGO_URI`，可從專案根目錄的 `.env` 或執行環境讀取；執行環境已設定的值優先。測試不使用應用程式的 `MONGO_URI` 或 `MONGO_DB_NAME`，自行建立 `deadline_radar_test_*` 資料庫，並將 Session Store 導向同一隔離資料庫；未設定 `TEST_MONGO_URI` 時會跳過。

隨機名稱使用 16 位十六進位尾碼，總長 36 bytes，以相容本次 Atlas 環境的名稱長度限制。結束時先驗證資料庫名稱符合測試前綴與格式，再逐一刪除該資料庫內的 collection 與資料，不要求帳號具有 `dropDatabase` 權限。

若手動啟動應用程式並以 `MONGO_DB_NAME=deadline_radar_test` 使用範例資料，Session 仍固定存於該 `MONGO_URI` 的 `session.sessions`；僅切換業務資料庫名稱不代表 Session 已隔離。

backend 目前於以下操作使用 MongoDB Transaction：

- 刪除課程及其關聯任務。
- 新增任務。
- 修改任務所屬課程。

新增任務及變更任務所屬課程時，後端在 Transaction 內更新目標課程的 `_taskRevision`，使任務寫入與刪課 Transaction 能透過寫入衝突機制協調，避免併發操作造成孤立任務。

環境須為支援 Transaction 的 replica set 或 sharded cluster，standalone MongoDB 不支援上述流程。MongoDB Atlas 可提供相容架構，本機測試環境亦須使用相容配置；實際部署及 Transaction 結果仍待整合測試確認。

第三步的提醒儲存介面亦使用 Transaction，同時保存批次快照與全域啟動時間，以及同時更新寄送成功紀錄與任務通知狀態；後續寄送服務須串接這些介面。第一步的連線、ping 與索引初始化本身不使用 Transaction。

### 1.3 環境變數

| 變數名稱 | 用途 |
| --- | --- |
| `MONGO_URI` | MongoDB 連線字串 |
| `MONGO_DB_NAME` | 業務資料庫名稱 |
| `TEST_MONGO_URI` | 自動整合測試專用連線字串，可透過 `.env` 或執行環境提供 |
| `SESSION_SECRET` | Session 簽章使用的密鑰 |
| `APP_ORIGIN` | 合法網站 Origin，供請求來源驗證使用 |
| `NODE_ENV` | 執行環境設定，影響 Session Cookie 等行為 |
| `PORT` | HTTP Server 監聽連接埠，部署時由平台提供或設定 |
| `CRON_SECRET` | 後續 GitHub Actions 呼叫內部提醒 API 的 Bearer 認證密鑰 |
| `RESEND_API_KEY` | 後續 Resend 寄送服務使用的 API key，僅保留於後端 |
| `RESEND_FROM` | 後續提醒信的寄件人，格式可為 `Deadline Radar <noreply@example.com>` |

環境變數設定範例存放於 `.env.sample`，實際設定則存放於本機 `.env` 或部署平台的環境變數設定，不得將真實憑證提交至 GitHub。

`app.js` 先載入 `.env`，再載入會建立 client 的模組，沿用 backend 的業務資料庫與 Session 設定。`CRON_SECRET`、`RESEND_API_KEY`、`RESEND_FROM` 目前僅預留設定，第一步初始化不要求其填入。啟停替身測試仍使用隔離設定，不讀取 `.env`。

正式部署時，`APP_ORIGIN` 須與網站實際 Origin 一致，不包含額外 URL 路徑。production 已設定 Express `trust proxy=1`，用於 Render 終止 HTTPS 後的代理轉送。HTTPS 代理登入發出 Secure Cookie、本機 HTTP 登入及 production HTTP 不發 Cookie 的自動測試已通過；真實 Render 部署仍待驗收。若更換部署環境，須重新確認可信代理範圍。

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
| `email` | String | 登入帳號及通知地址 | 無 |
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
- 目前 Email 會移除前後空白，但尚未統一大小寫或完整驗證 Email 格式。
- `preference` 須為非負安全整數。
- 依團隊功能規劃，`preference` 的單位為天。
- 使用者可修改名稱及提醒設定。
- 使用者註冊後不提供 Email 修改功能，以維持資料歸屬的一致性。

> 實作備註：backend 於 Server 啟動時建立 `users.email` 唯一索引，成功後才開始接收請求。註冊流程將重複 Email 或資料庫重複鍵錯誤（`11000`）轉為 HTTP 400，訊息為 `email already exists`。
>
> 此機制已於 backend 分支實作，併發註冊仍待實際整合測試。Email 格式及大小寫正規化政策尚待確認；若調整，須同步考量登入查詢、唯一索引及 `owner` 資料關聯。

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
| `notified` | Boolean | 已由 Resend 接受該任務的提醒通知；成功更新儲存介面已實作 | 新任務預設 `false` 尚待串接；舊資料缺少欄位視為 `false` |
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
- 新增任務及變更任務所屬課程時，課程驗證、目標課程 `_taskRevision` 更新及任務寫入於同一 Transaction 完成；Transaction 失敗不得保留部分寫入結果。
- `type` 僅接受 `homework` 或 `test`。
- 新增任務時，`description` 為選填欄位，未提供或傳入 `null` 時儲存為空字串，資料庫中仍保留此欄位。
- 修改任務時，省略 `description` 代表保留原值；傳入 `null` 或空字串代表清空為空字串。
- API 的 `endTime` 須符合第 4.2 節的日期輸入驗證規則，通過後以 BSON Date 型別儲存。
- 使用者僅能查詢、修改及刪除自己的任務。

#### 通知狀態

- 作業與考試均適用提醒，`notified` 表示通知狀態，不代表任務完成狀態。
- 查詢須相容既有缺少 `notified` 的任務，不以回填舊資料為啟用前提。
- Resend 接受請求並回傳 email ID 後，只將該封彙整信內的任務標記為 `true`。
- 寄送失敗或結果不明時不更新此欄位，隔天仍依當日條件正常判斷。
- `notified` 由後端通知流程維護，不作為一般任務 API 可任意修改的輸入。
- 第三步已提供 `recordSuccess`，以 Transaction 同時保存成功紀錄與任務標記；實際 Resend 成功後才可呼叫。新任務預設值及外部寄送串接仍待後續完成。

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

### 2.5 notify-history

儲存提醒流程所需的全域控制、每日批次、固定信件及忽略紀錄，全部放在同一 collection，以 `kind` 區分。第一步建立索引；第三步由 `lib/reminder-history.js` 提供下列文件寫入與狀態轉換。這些介面尚待後續寄送服務與 API 呼叫，不會於伺服器啟動時自動建立批次或寄信。

| kind | 用途 | 主要欄位及型別 |
| --- | --- | --- |
| `control` | 全域自動新批次啟動限制 | `_id: "deadline-reminder-control"`、`lastBatchStartedAt: Date`、`lastBatchId: ObjectId`；首次建立空控制紀錄時可尚無啟動時間 |
| `batch` | 每日批次及快照摘要 | `_id: ObjectId`、`batchDate: String`、`snapshotAt: Date`、`startedAt: Date`、`status: String`、`recipientCount: Number`、`taskCount: Number` |
| `recipient` | 每位使用者的固定信件與寄送結果 | `_id: ObjectId`、`batchId: ObjectId`、`batchDate: String`、`userId: ObjectId`、`taskIds: ObjectId[]`、資料與請求快照、`idempotencyKey: String`、`status: String` |
| `ignored` | 被忽略的自動呼叫 | `_id: ObjectId`、`attemptId: String`、`attemptedAt: Date`、`batchDate: String`、`reason: String`，以及可取得的相關批次／前次啟動資訊 |

#### 快照、狀態與識別碼

- `batchDate` 為依 `Asia/Taipei` 計算的 `YYYY-MM-DD` 日期字串；其他時間戳記以 BSON Date 儲存。
- `recipient.userId` 參照 `users._id`；收件 Email 另外保存在快照內。既有 `req.session.userId` 使用 Email，不可直接當作此 ObjectId 欄位使用。
- `recipient.batchId` 參照同 collection 中 `kind = batch` 的 `_id`；`taskIds` 保存此封信涵蓋的任務 `_id`。
- 快照須保存使用者提醒設定、任務與課程資料，以及完整 Resend 請求內容：寄件人、收件人、主旨、純文字內文。人工重跑只使用快照。
- `recipient.status` 涵蓋 `pending`、`sending`、`succeeded`、`failed`、`unknown`。
- 寄送執行權包含 claim token、租約到期時間與嘗試次數，供原子取得執行權及中斷後接手使用。
- `sentAt: Date` 與 `resendEmailId: String` 僅在確認 Resend 成功後寫入；未成功時可省略。
- 同一封信的人工重試使用相同 idempotency key 與完整請求內容。
- 只記錄必要錯誤原因，不保存 API key、`CRON_SECRET` 或 Authorization header。

第三步的具體欄位如下：

- `batch.status` 初始化為 `ready`；沒有符合任務時為 `completed`。`recipientCount`、`taskCount` 為快照總數，實際寄送結果以每筆 recipient 狀態為準，供第五步彙整回應。
- `recipient.snapshot` 保存 `user`（僅 `_id`、`name`、`email`、`preference`）、`tasks`、`courses`、`snapshotAt`。不複製密碼雜湊。
- `recipient.payload` 固定保存 `from`、`to`、`subject`、`text`；`idempotencyKey` 為 `deadline/<batchId>/<userId>`，接手或重試不更新這兩個欄位。
- `claimToken: String` 每次取得寄送權重新產生；`claimedAt: Date`、`leaseExpiresAt: Date` 記錄租約，`attemptCount: Number` 初始為 0，每次取得或接手時加 1。
- `lastError` 僅保存 `reason` 與 `at`。reason 限定為 `provider_rejected`、`request_timeout`、`connection_error`、`interrupted`、`unknown_error`，不接受原始錯誤物件或任意錯誤訊息。
- 忽略原因為 `same_day_batch_exists` 或 `within_global_interval`，每次忽略均建立獨立 `ignored` 紀錄，且不變更 control 的啟動時間。

#### 已實作索引

相關程式：`lib/initialize-database.js`、`bin/www`。

| 索引名稱 | Key | 約束／篩選 |
| --- | --- | --- |
| `_id_` | `_id` | MongoDB 內建唯一索引，供固定 `_id` 的 control 紀錄使用 |
| `notify_batch_date_unique` | `batchDate` | 唯一；僅 `kind = batch` |
| `notify_recipient_date_user_unique` | `batchDate`、`userId` | 唯一；僅 `kind = recipient` |
| `notify_batch_status` | `batchId`、`status` | 查詢索引；僅 `kind = recipient` |

後三者使用 `partialFilterExpression`，避免同一 collection 的 control 或多筆 ignored 紀錄受到不適用的唯一約束。查詢部分索引時須包含對應 `kind` 條件。此 collection 不設定 TTL，不自動刪除成功或去重紀錄；Session 的 TTL 索引維持原有設定。

#### 初始化與關閉

啟動時，共用業務 client 須完成連線、ping、`users.email` 唯一索引及上述提醒索引，同時等待 Session Store 的連線與 TTL 索引完成，才開始接受 HTTP 請求。任一初始化失敗都停止啟動，等待兩邊初始化結束後嘗試關閉兩個 client。

收到 `SIGINT`／`SIGTERM` 時，沿用 backend 的 HTTP 請求排空及兩個 client 關閉流程；重複訊號不重複關閉，關閉逾時則以失敗狀態結束。第一步不插入 control、batch、recipient 或 ignored 業務紀錄。

## 3. 資料關聯（Data Relationships）

### 3.1 關聯說明

系統透過 Email 及 ObjectId 建立 Collections 之間的參照關係。

| 來源欄位 | 參照欄位 | 關聯 |
| --- | --- | --- |
| `users.email` | `courses.owner` | One-to-Many（1:N） |
| `users.email` | `tasks.owner` | One-to-Many（1:N） |
| `courses._id` | `tasks.course_id` | One-to-Many（1:N） |
| `users._id` | `notify-history.userId`（recipient） | One-to-Many（1:N） |
| `tasks._id` | `notify-history.taskIds[]`（recipient） | 多任務彙整至一封信；跨批次可能保留同一任務的紀錄 |
| `notify-history._id`（batch） | `notify-history.batchId`（recipient） | One-to-Many（1:N） |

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
        Boolean notified
        String owner FK
        Date createAt
        Date updateAt
    }
```

MongoDB 不會自動強制執行關聯式資料庫的外鍵約束，因此資料歸屬及參照完整性須由後端程式負責驗證。

圖中的 PK 表示主要識別碼，UK 表示唯一索引欄位，FK 表示邏輯上的參照欄位，而非 MongoDB 原生的外鍵約束。`_taskRevision` 為內部 Transaction 控制欄位，不改變原有資料關聯。

上圖呈現原有業務資料；新增通知紀錄的參照關係見第 3.1 節。`notified` 可於舊資料中省略，由成功儲存介面寫入 `true`。快照屬歷史資料，讀取及重跑時不依即時任務或課程資料重建信件。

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
- 提醒的快照、批次啟動、忽略、租約及成功寄送時間（規劃欄位）。

MongoDB 的 BSON Date 以 UTC 時間為基準儲存，前端顯示時再轉換為對應時區。

`notify-history.batchDate` 是供每日去重使用的臺灣日曆日期字串，不屬於上述 BSON Date 時間戳記。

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

### 4.4 Email 提醒排程（規則已確認，寄送流程待實作）

依 issue #10 及本次排程更正，GitHub Actions 每天臺灣時間 **08:30**（UTC 00:30，cron：`30 0 * * *`）以 `Authorization: Bearer <CRON_SECRET>` 呼叫 `POST /internal/reminders/deadline`，允許平台延遲。未通過認證須回傳 401，不處理寄送。

1. **全域新批次限制**：僅自動正常啟動的新批次需距上次取得全域啟動權嚴格超過 23 小時，剛好 23 小時亦忽略；同一臺灣日期最多建立一個批次。透過資料庫原子操作及唯一索引控制。
2. **錯誤觸發**：未通過限制直接忽略，只在 `notify-history` 記錄原因，不建立快照，也不更新全域計時。
3. **每日固定資料**：通過限制後，在排程實際執行時一次保存全批資料。後續新增資料不併入當日信件，人工重跑不重新篩選。
4. **提醒區間**：設 `users.preference = N`，納入臺灣截止日期介於今天至今天加 N 天（含起訖）、`endTime` 嚴格晚於快照時間、且 `notified` 不為 `true` 的所有作業與考試。N 為 0 時只納入今天尚未截止的任務。
5. **區間邊界**：使用今天臺灣時間 00:00 至今天加 N 加 1 天的 00:00 前，配合尚未截止條件，換算成 UTC 查詢。不可直接比較 UTC 日期或只選第 N 天。
6. **信件內容**：每人每日最多一封繁體中文純文字彙整信，列出任務名稱、說明、課程與臺灣時間的到期日；沒有符合任務時不寄。
7. **成功處理**：Resend 接受請求並回傳 email ID 即視為成功，同時保存成功紀錄並標記信內任務 `notified: true`，不等待送達或處理退信。
8. **人工重跑**：僅重試當日既有快照的未成功項目，沿用原內容與去重 key；成功者跳過。沒有快照就不建立新批次。人工重跑不受全域 23 小時限制，也不重設計時。
9. **失敗與隔日**：單人失敗不阻止其餘使用者，最終回傳結果數量並讓 Actions 顯示失敗。失敗或結果不明時不標記任務，隔天仍可依當日條件納入，不因未知結果阻擋使用者的新信件。

本次以降低漏接為優先，接受外部已寄出但本地未確認成功時，隔日可能再次通知。第一版僅人工重跑，自動重試列為後續待辦；此次不處理修改截止日或倒數設定的特殊情境。

批次快照與全域啟動時間已透過同一 Transaction 保存；成功紀錄與任務通知標記也已提供同一 Transaction 的儲存介面。外部 Resend 呼叫必須放在 Transaction 外，實際寄送、內部 API 與 workflow 尚待後續實作。

### 4.5 日期與任務查詢（第二步已實作）

相關程式：`lib/reminder-tasks.js`。

- `getTaipeiReminderRange(now, countdown)` 回傳臺灣今天 00:00 的 `start` 與最後一天隔日 00:00 的 `endExclusive`，兩者以 UTC Date 表示，不使用伺服器本地時區。
- `buildReminderTaskFilter(user, now)` 使用 `user.email` 與目前的 `user.preference` 建立條件，篩選作業／考試、範圍內且嚴格晚於 `now` 的截止時間，以及 `notified` 不為 `true` 的任務。
- `findReminderTasks(db, user, now, { session })` 執行查詢，依截止時間與 `_id` 排序；可傳入同一 MongoDB session，供第三步一致快照交易使用。
- 呼叫端須固定傳入同一批次時間，避免查詢過程跨午夜而改變日期。提醒天數沿用非負安全整數規格；若範圍超過 Date 可表示的最大日期，就不加日期上界，涵蓋所有可儲存的未來日期。
- 查詢保留任務原始內容，不回填缺少的 `notified`，不標記成功、不寄信；新任務的預設值與寄送成功更新仍待後續串接。

已加入臺灣午夜、跨月／年、閏日、提前零天、主機時區獨立性及真實 MongoDB 篩選的測試，包含截止時間等於 `now`、最後一天最後一毫秒、上界排除、資料歸屬與舊欄位相容性。

第二步驗證：完整 `npm test` 共 **181 項通過、0 項失敗、0 項跳過**，包含上述真實 MongoDB 查詢與 session 相容測試；測試使用隔離資料庫並於結束後清理。

### 4.6 批次快照、寄送權與結果儲存（第三步已實作）

相關程式：`lib/reminder-history.js`，以 `createReminderHistory({ client, databaseName })` 共用既有業務 client，不另開連線。

| 介面 | 行為 |
| --- | --- |
| `createScheduledBatch({ now, from, renderEmail })` | 判斷全域間隔及每日唯一性；保存批次、使用者／任務／課程快照及完整信件資料，或寫入忽略紀錄 |
| `getBatchForRetry(now)` | 僅讀取當日既有批次與固定 recipient；沒有批次回傳 `null`，不建立控制或快照紀錄 |
| `claimRecipient({ recipientId, now, leaseMs })` | 原子取得當日 pending／failed／unknown，或租約已到期的 sending 紀錄；已成功或仍被有效持有者回傳 `null` |
| `renewClaim({ recipientId, claimToken, now, leaseMs })` | 僅當日有效持有者可延長租約，不縮短現有租約 |
| `recordFailure({ recipientId, claimToken, now, status, reason })` | 有效持有者記錄 failed／unknown，清除執行權；任務維持未通知 |
| `recordSuccess({ recipientId, claimToken, now, resendEmailId })` | 有效持有者以 Transaction 保存成功時間與 email ID，並只標記快照 taskIds 且符合 owner 的任務 |

#### 一致快照與全域限制

- 首次呼叫可建立尚無啟動時間的 control 單例。批次的 `lastBatchStartedAt`、`lastBatchId` 更新與所有快照文件，則在 `readConcern: snapshot`、`writeConcern: majority` 的同一 Transaction 中提交。
- 每個新批次均寫入同一 control 文件，使並行呼叫產生寫入衝突並重試判斷；搭配日期唯一索引，避免跨午夜呼叫繞過 23 小時限制。
- 剛好 23 小時仍忽略；同一日期即使已超過 23 小時，也不建立第二批。忽略紀錄不推進計時，也不建立 recipient 快照。
- 任務查詢與課程查詢使用同一 session，依據同一讀取視圖；快照建立失敗時，部分收件者、批次與全域啟動時間全部 rollback。
- 若任務缺少有效的同 owner 課程，或產生信件內容失敗，整個快照交易失敗，避免提交不完整的批次；已存在的空 control 不會因此啟動 23 小時計時。
- 第四步須提供純函式 `renderEmail(snapshot)`，回傳 `subject`、`text`；`from` 與 `to` 由批次服務保存。MongoDB 可能重試交易，因此產生器不得寄信或執行其他外部副作用。

#### 租約與中斷接手

- `leaseMs` 為呼叫端明確傳入的正安全整數，單位為毫秒，本階段不預設固定長度。
- 快照使用固定批次時間；取得、續租及回報結果的 `now` 則須使用各操作當下的時間，不能沿用數分鐘前的快照時間。
- 租約最多到該臺灣日期的下一個午夜；到期時間等於 now 即可由其他執行者接手，已到期的持有者不能回報成功。
- 每次接手更新 claim token。續租、成功、失敗回報均檢查 token、sending 狀態、當日日期及尚未到期的租約，過期或舊持有者回傳 `null`，不能覆寫新持有者結果。
- 接手沿用完整 payload 與去重 key，透過人工重跑觸發；本階段沒有自動排程接手或寄信。
- 結果不明時仍可在當日以原 key 重試；隔天新的批次正常判斷尚未通知任務，不受昨日 unknown 紀錄阻擋。
- 成功儲存交易失敗時，recipient 與任務標記一起 rollback，保留原有執行權狀態供恢復。

這些方法提供後續寄送服務的儲存基礎；Resend 接受成功後才可呼叫 `recordSuccess`。第五步會串接整批處理、結果彙整及 HTTP 回應。

第三步驗證：完整 `npm test` 共 **198 項通過、0 項失敗、0 項跳過**。新增的真實 MongoDB 批次測試涵蓋 15 個情境，包括首批／跨午夜並行、23 小時邊界、固定及一致快照、交易 rollback、租約到期接手、舊 token 防護，以及成功紀錄與任務標記的原子更新。使用隨機隔離資料庫，完成後已清理測試 collection。

## 5. API 與資料庫欄位對應

部分 API 請求欄位與資料庫儲存欄位不同，後端須進行必要的資料轉換。

| 功能 | API 欄位 | 資料庫欄位 | 處理方式 |
| --- | --- | --- | --- |
| 使用者註冊 | `name` | `users.name` | 儲存使用者名稱 |
| 使用者註冊 | `email` | `users.email` | 儲存登入帳號 |
| 使用者註冊 | `password` | `users.passwdHash` | bcrypt 雜湊 |
| 使用者註冊 | `preference` | `users.preference` | 轉換並驗證非負安全整數 |
| 修改名稱 | `new_name` | `users.name` | 更新使用者名稱 |
| 修改提醒設定 | `new_countdown` | `users.preference` | 驗證非負安全整數 |
| 新增／修改課程 | `course_name` | `courses.name` | 儲存課程名稱 |
| 新增／修改任務 | `title` | `tasks.title` | 儲存任務名稱 |
| 新增／修改任務 | `course_id` | `tasks.course_id` | String 轉換為 ObjectId，驗證課程歸屬 |
| 新增／修改任務 | `endTime` | `tasks.endTime` | 依第 4.2 節驗證含秒數與明確時區的字串，再轉換為 Date；修改時省略則保留原值 |
| 新增任務 | `description` | `tasks.description` | 省略或傳入 `null` 時使用空字串 |
| 修改任務 | `description` | `tasks.description` | 省略則保留原值；`null` 或空字串則清空 |
| 新增／修改任務 | `type` | `tasks.type` | 驗證任務類型 |
| 新任務通知預設值（待實作） | 後端內部設定 | `tasks.notified` | 預設 `false`，不接受前端任意設定 |
| 提醒成功（儲存介面已實作，寄送串接待完成） | Resend 成功回應 | `notify-history`、`tasks.notified` | 保存成功時間與 email ID，只標記信內任務 |

`owner` 由後端依登入 Session 取得，不應直接信任前端傳入的使用者識別資訊。`_taskRevision` 由後端內部維護，不作為前端輸入欄位。

本節僅記錄與資料庫欄位相關的轉換方式，完整 API Request、Response 及 HTTP Status Code 由 backend 的 `docs/openapi/` 維護。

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
- 已建立 Email 唯一索引的資料庫亦會拒絕相同 Email 字串的重複資料。
- 不需手動匯入 `sessions`。
- 不得任意刪除或覆蓋共用資料庫中的既有資料。

手動啟動後端並使用上述匯入的範例資料時，可於獨立開發環境的 `.env` 設定：

```dotenv
MONGO_DB_NAME=deadline_radar_test
```

此設定僅切換業務資料庫；Session 仍存於同一 `MONGO_URI` 的 `session.sessions`，須另行確認環境隔離。

`npm run test:integration` 可從專案根目錄 `.env` 讀取專用的 `TEST_MONGO_URI`，也可由執行環境提供；後者優先。測試自行建立資料與隨機命名的資料庫，結束後清理測試 collection 與資料，不使用上述手動匯入的固定資料庫，也不回退使用應用程式的 `MONGO_URI`。未設定時會跳過。

```dotenv
# 專用測試連線；請替換為實際測試環境。
TEST_MONGO_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0
```

設定後執行 `npm run test:integration`。測試會驗證真實的部分唯一索引、重複初始化及 Session／Transaction 相容性，不寄送真實 Email。啟停等替身測試仍維持不讀 `.env` 的隔離行為。

資料庫須符合第 1.2 節的 Transaction 支援要求。僅設定 `MONGO_DB_NAME` 不會使 standalone MongoDB 支援新增任務、變更任務所屬課程及刪除課程所需的 Transaction 機制。

既有 Sample Data 可省略 `_taskRevision`，由後端於相關 Transaction 操作中維護。依本輪 Code Review 的唯讀資料檢查，既有 30 筆範例資料的 Email 唯一性及參照關聯符合目前模型；此結果不等同 API 整合測試通過。

既有 18 筆範例任務均未包含 `notified`，依本次確認規則視為尚未通知，無須立即回填；不需手動匯入 `notify-history`，其索引由應用程式初始化建立，業務紀錄由後續流程寫入。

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

## 8. 實作進度及待確認事項

以下依 backend commit `3c1b708` 整理目前實作進度及後續改善事項。「已實作／已完成」表示 backend 分支已有對應程式碼；隔離測試與真實資料庫、部署驗收分開記錄。

Email 提醒項目另依目前 `feat/mail` 在 backend 基礎上的第一步變動標示；「規則已確認」不代表已完成寄送或部署。

| 項目 | 目前狀態 | 待確認／後續建議 |
| --- | --- | --- |
| Email 唯一性 | 已實作唯一索引及重複鍵處理，隔離測試通過 | 真實唯一索引與併發註冊仍待整合測試驗收 |
| Email 格式與大小寫 | 待改善 | 確認格式驗證及正規化政策 |
| 課程級聯刪除 | 已實作 Transaction，隔離測試通過 | 真實 Transaction、關聯任務刪除及 rollback 仍待整合測試驗收 |
| 任務寫入 Transaction | 已實作，隔離測試通過 | 真實新增任務、變更課程與刪課的併發操作仍待整合測試驗收 |
| `_taskRevision` | 已實作 | 維持內部欄位用途，既有資料無須遷移 |
| 任務完成狀態 | 尚未實作，非本次提醒範圍 | 不與 `notified` 通知狀態混用 |
| 時間戳記命名 | 已實作，命名尚未統一 | 保留既有命名；若統一須同步修改程式及範例資料 |
| Collection 驗證 | 已有程式輸入驗證 | 尚未使用 MongoDB Schema Validation，後續視需求評估 |
| Session Store 生命週期 | 已完成，隔離測試通過 | 已涵蓋連線與 TTL 索引初始化失敗及關閉；真實資料庫仍待驗收 |
| Session ID 更新 | 已完成，隔離測試通過 | 已涵蓋新 Cookie 登入、舊 Cookie 失效、錯誤帳密不更新及更新／儲存失敗重試 |
| Session Cookie 部署設定 | 程式與代理測試已完成 | production 已設 trust proxy=1；真實 Render HTTPS／Secure Cookie 仍待部署驗收 |
| 失效帳號 Session | 待改善 | 確認帳號重置或刪除後的 Session 撤銷策略 |
| 登入失敗回應 | 已完成，隔離測試通過 | 帳號不存在及密碼錯誤均為 403 login failed |
| API 文件 | 已完成 14 個端點的 Swagger / OpenAPI，文件測試通過 | 已補充登入／登出來源 Header 參數；後續修改須同步契約 |
| Email 提醒資料庫基礎 | 第一步已實作 | 已整合 ping、Email／提醒索引及既有雙 client 啟停流程，真實資料庫另需驗收 |
| 日期與提醒任務查詢 | 第二步已實作 | 固定時間、臺灣日曆區間、尚未截止、作業／考試及舊資料 `notified` 相容；可供快照交易使用 |
| `tasks.notified` | 成功更新儲存介面已實作，新任務預設值與寄送串接待完成 | 舊資料缺少欄位視為未通知；成功紀錄與信內任務標記同一交易更新 |
| 每日快照與寄送紀錄 | 第三步已實作 | 四種 kind 共用 `notify-history`；同日重跑沿用快照與去重 key |
| 全域限制與寄送權 | 第三步已實作 | 嚴格超過 23 小時、忽略紀錄、日期唯一性、原子 claim、租約與舊 token 防護 |
| Email 提醒排程 | 規則已確認，API／workflow 待實作 | 臺灣 08:30；自動新批次須嚴格超過全域 23 小時間隔 |
| 自動重試 | 後續待辦 | 第一版只提供人工重跑，失敗任務隔日正常判斷 |
| Seed Script | 尚未實作 | 評估新增自動化資料初始化程式 |
| TronClass 匯入 | 已完成研究、PoC 及資料設計 | 待實作正式 Import API、唯一索引及前端預覽整合 |

### 8.1 資料庫及部署驗收項目

歷史紀錄：2026/12/10 於上述 backend 參考版本執行 `npm test`：152 項通過、0 項失敗、1 項 MongoDB 整合測試跳過。當時未提供 `TEST_MONGO_URI`，沒有連線真實資料庫或操作部署環境。

已通過的隔離測試包含輸入驗證、日期處理、跨帳號權限、Transaction 替身的 rollback 與併發情境、真實 HTTP／MemoryStore 的登入登出與 Session ID 更新、HTTPS 代理 Cookie，以及啟停流程。OpenAPI 驗證與文件覆蓋的 10 項測試也包含於此次 `npm test`。

本次 mail 第一步驗證（2026/12/10）：在目前 backend 基礎上執行 `npm test`，**170 項通過、0 項失敗、0 項跳過**。整合測試使用 `.env` 的 `TEST_MONGO_URI` 連線，通過 9 項真實 MongoDB 子案例，包含提醒部分唯一索引與重複初始化、Session 格式與 TTL、登入登出、課程級聯刪除、Transaction rollback、併發新增／移動任務及重複註冊。已清除本次與失敗嘗試留下的測試 collection；沒有執行 Render 部署或真實 Email 寄送。

以下核取方塊專指真實資料庫或部署環境驗收，隔離測試通過不視為這些項目完成。須於獨立測試環境執行，不得直接修改正式資料庫進行測試。

- [x] 驗證相同 Email 的併發註冊不會建立重複帳號。
- [ ] 驗證不同使用者之間的資料隔離。
- [x] 驗證刪除課程時會一併刪除相關任務。
- [x] 驗證 Transaction 失敗時能正確 rollback。
- [x] 驗證新增任務與刪除課程的併發操作。
- [x] 驗證變更任務所屬課程與刪除課程的併發操作。
- [x] 驗證登入、Session 儲存及登出流程。
- [ ] 驗證登入後 Session ID 更新及登出後舊 Cookie 失效。
- [ ] 驗證 Render 部署環境中的 Session Cookie 行為。
- [ ] 驗證業務資料庫及 Session Store 的初始化與關閉流程。

backend 已提供相關自動化測試及 API 文件檢查指令：

```bash
npm test
npm run docs:check
npm run test:integration
```

整合測試須透過 `.env` 或執行環境的 `TEST_MONGO_URI` 指向支援 MongoDB Transaction 的獨立測試環境；此指令建立隨機命名的測試資料庫，結束後清理其中的 collection 與資料，未設定時跳過。上方 152 項通過的數字為原 backend 參考版本的歷史紀錄，不包含此次 mail 第一步的新增測試。

目前新增驗收項目：

- [x] 真實 `notify-history` 部分唯一索引與重複初始化。
- [ ] 真實提醒索引失敗時的 HTTP 啟動阻擋與雙 client 釋放。
- [x] 儲存層的並行執行權、Transaction、快照重跑與 `notified` 原子更新。
- [ ] 後續 Resend 寄送與內部 API 的完整串接。

本次已驗證上述 MongoDB Transaction 與 Session 資料相容性；Render 部署及其餘未勾選項目仍待驗收。

## 9. TronClass 匯入擴充（規劃中）

為減少使用者手動輸入課程及截止事項的時間，系統規劃支援 TronClass 資料匯入功能。

目前已完成技術可行性研究、概念驗證（PoC）及資料匯入設計，建議透過 Chrome Extension 取得使用者已登入的 TronClass 待辦資料。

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
- 已匯入任務若允許修改所屬課程或任務類型，須避免影響外部識別碼的去重機制。
- 刪除已匯入的課程或任務後，重新匯入可能再次建立相關資料，須於操作介面提供適當說明。

上述內容為整合設計要求，實際 Transaction 範圍、來源識別規則及匯入更新策略仍待團隊確認。現有匯入設計的唯一索引提案暫不變更。

### 9.5 相關設計文件

上述欄位為目前提出的設計規格，尚未實作於正式後端，須與團隊確認資料庫索引、API 契約及資料更新規則後進行整合。

詳細技術研究及匯入規格請參考：

- [TronClass Research](./tronclass-research.md)
- [TronClass Mapping](./tronclass-mapping.md)
