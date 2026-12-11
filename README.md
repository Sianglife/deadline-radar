# deadline-radar


## 執行

需要 Node.js **22.19.0 以上**及 npm，以符合目前鎖檔中的開發與測試依賴需求。

MongoDB 須使用支援 Transaction 的 **replica set 或 sharded cluster**。新增任務、變更任務所屬課程及刪除課程會使用 Transaction；standalone MongoDB 無法支援這些操作。

先安裝依賴：

```sh
npm ci
```

將 [.env.sample](.env.sample) 複製為 `.env`，依環境填入以下設定：

| 變數 | 設定方式 |
| --- | --- |
| `MONGO_URI` | 必填，指向上述支援 Transaction 的 MongoDB 連線字串。 |
| `SESSION_SECRET` | 必填，固定保存的隨機密鑰；可用下方指令產生。 |
| `MONGO_DB_NAME` | 主要資料庫名稱，未設定時預設為 `deadline_radar`；Session 固定存於 `session.sessions`。 |
| `APP_ORIGIN` | 允許登入與登出的來源，格式為 scheme + host + port，不含路徑；開發環境未設定時預設為 `http://localhost:3000`，正式環境必填。 |
| `TEST_MONGO_URI` | 可選的專用整合測試連線，可設定於 `.env`；測試另建隨機資料庫，不使用 `MONGO_DB_NAME`。 |
| `CRON_SECRET` | 預留給後續 GitHub Actions 提醒 API 的認證，第一步啟動不要求填入。 |
| `RESEND_API_KEY` | 預留給後續 Resend 寄送服務，僅保留於後端。 |
| `RESEND_FROM` | 預留給後續提醒信的寄件人名稱與地址。 |

產生 `SESSION_SECRET` 後，將輸出填入 `.env`，後續啟動沿用同一值：

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

完成設定後啟動：

```sh
npm run start
```

預設執行於 [http://localhost:3000](http://localhost:3000)。

啟動時會等待主要資料庫連線、ping、email 唯一索引、`notify-history` 索引及 Session Store 的連線與 TTL 索引完成，任一初始化失敗就停止啟動。關閉時會先停止 HTTP 請求，再釋放主要資料庫與 Session Store 的兩個 client。

提醒索引由 `lib/initialize-database.js` 初始化：`kind = batch` 的 `batchDate` 唯一、`kind = recipient` 的 `(batchDate, userId)` 唯一，以及同 kind 的 `(batchId, status)` 查詢索引。control 紀錄沿用 MongoDB 的 `_id` 唯一約束；`notify-history` 不設 TTL。第一步只建立索引，不寫入提醒業務紀錄。

提醒規劃採每天臺灣時間 **08:30**（UTC 00:30，cron `30 0 * * *`）；目前已實作日期查詢與批次／寄送權儲存，實際寄送、內部 API 與 workflow 尚待後續實作，完整規則見 [data-schema.md](docs/data-schema.md)。

`lib/reminder-history.js` 使用既有 client 提供每日固定快照、全域 23 小時限制、忽略紀錄，以及原子寄送權、續租與中斷接手。建立快照時須提供第四步的純信件產生器，租約長度由呼叫端傳入；資料庫交易內不呼叫 Resend。成功儲存介面會在同一交易標記信內任務，API 串接時須於 Resend 接受請求後呼叫。

## API 文件

啟動後開啟 [Swagger UI](http://localhost:3000/docs/)，以 User、Course、Task、Preference 四組呈現全部 14 個端點。
完整 OpenAPI 規格位於 [openapi.json](http://localhost:3000/docs/openapi.json)。

使用 Try it out 時，先呼叫 `/login/` 登入，再操作其他端點；瀏覽器會自動保存及攜帶同源的 `session` Cookie，無須手動在 Authorize 輸入。
註冊不會自動登入；建立任務前，先建立課程並使用回傳的 `course_id`。

`POST /login/` 與 `POST /logout/` 必須攜帶符合伺服器 `APP_ORIGIN` 的 `Origin` header；僅在未提供 `Origin` 時，才改以 `Referer` URL 的 origin 驗證。若 `Origin` 已提供但無效或不符，即使 `Referer` 正確也會拒絕；兩者皆缺少同樣回傳 `403 invalid request origin`。瀏覽器會管理來源 header；使用 curl 等非瀏覽器客戶端時，須自行傳送，例如 `Origin: http://localhost:3000`。詳細規則見 Swagger UI 的 parameters 說明。

本機 curl 範例（請先註冊範例帳號；正式環境請將網址與 `Origin` 換成實際 HTTPS 網址及 `APP_ORIGIN`）：

```sh
# 登入並保存 Cookie
curl -c session.cookies -X POST 'http://localhost:3000/login/' -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' --data '{"email":"student@example.com","password":"example-password"}'

# 攜帶 Cookie 登出，並更新 Cookie 檔案
curl -b session.cookies -c session.cookies -X POST 'http://localhost:3000/logout/' -H 'Origin: http://localhost:3000'
```

文件由 `swagger-jsdoc` 組合 `docs/openapi/*.yaml`，並透過 `swagger-ui-express` 顯示。新增或修改路由時，同步更新對應 YAML；共用資料結構與錯誤回應放在 `schemas.yaml`。
文件路由不要求登入；Try it out 會實際讀寫 API 資料。正式環境的 Session Cookie 需要 HTTPS。

## Render 部署

正式環境請設定 `NODE_ENV=production`，並將 `APP_ORIGIN` 設為網站對外的 HTTPS origin（例如 `https://deadline-radar.onrender.com`，不含路徑），供登入與登出的來源檢查使用。

Render 在代理端終止 HTTPS，再透過 HTTP 轉送給 Express。在`production` 環境設定 `trust proxy=1`，信任最靠近應用程式的代理提供的 `X-Forwarded-Proto`，讓 HTTPS 登入能發出帶有 `Secure` 的 Session Cookie。
目前的設計為適用 Render 的部署環境，若換其他部署平臺，須依照流程再修改信任範圍。

## 測試

執行 `npm test` 可跑完整測試，涵蓋四組路由的正常流程、輸入驗證、未登入與跨帳號權限、密碼處理、截止時間、500 回應、刪課 Transaction rollback 及啟動流程。

執行 `node --test test/proxy-login.test.js` 可驗證正式環境的 HTTPS 代理登入會發出 Secure Cookie，並能攜帶 Cookie 存取 `/user`；也涵蓋正式環境 HTTP 不發出 Cookie，以及本機 HTTP 登入。

執行 `npm run docs:check` 可驗證 OpenAPI 規格、全部 14 個端點的文件覆蓋、文件頁面與靜態資源，以及實際 HTTP／Cookie 登入登出流程。

啟停、路由等替身測試使用隔離的記憶體資料庫與 Session MemoryStore，不讀取 `.env`。MongoDB 整合測試會從 `.env` 或執行環境讀取 `TEST_MONGO_URI`，執行環境的值優先；未設定時跳過，不回退使用應用程式的 `MONGO_URI`。

執行 MongoDB 整合測試時，可在 `.env` 將 `TEST_MONGO_URI` 設為專用測試 replica set 或 sharded cluster 的連線字串，再執行 `npm run test:integration`。測試會建立 36 bytes 的隨機 `deadline_radar_test_*` 資料庫名稱，結束後逐一刪除測試 collection 與資料，不要求 `dropDatabase` 權限。測試包含提醒索引的唯一約束及重複初始化，不寄送真實 Email。

`npm run test:integration` 同時執行既有 backend 與提醒批次整合測試。批次測試涵蓋同時觸發、23 小時邊界、跨午夜、快照一致性／rollback、固定內容重跑、租約到期接手、舊持有者防護，以及成功紀錄與任務標記的原子性。

## LLM Usage
### Backend
+ API Routes 人工實作 user、task 後，由 LLM 重複生成其他功能的 CURD API 端點，再由人工審核
+ 由 LLM 檢查是否有可改善的程式流程，下列為已採納者
    + API Routes 中，輸入資料審核流程
    + 讓整個 Server 共用 MongoDB 的 client（額外人工查資料研究，LLM 負責修改 bin/www 部分）
    + 避免更新、刪除等 DB 操作的時間差，造成資料重複或遺失對應的情況，LLM 建議修改透過 Transaction() 實作
+ Swagger Docs
+ Test File
