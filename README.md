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
| `MONGO_URI` | 完整後端模式必填，指向上述支援 Transaction 的 MongoDB 連線字串。 |
| `SESSION_SECRET` | 完整後端模式必填，固定保存的隨機密鑰；可用下方指令產生。 |
| `MONGO_DB_NAME` | 主要資料庫名稱，未設定時預設為 `deadline_radar`；Session 固定存於 `session.sessions`。 |
| `APP_ORIGIN` | 允許登入、登出與 TronClass 匯入的來源，格式為 scheme + host + port，不含路徑；開發環境未設定時預設為 `http://localhost:3000`，正式環境必填。 |
| `ALLOW_ORIGIN_LOCAL` | 僅設為 `true` 時，額外允許 `http://localhost:3000`；設為 `false` 或未設定時，維持原本 `APP_ORIGIN` 的來源檢查及開發環境預設值。 |

產生 `SESSION_SECRET` 後，將輸出填入 `.env`，後續啟動沿用同一值：

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

完成設定後啟動：

```sh
npm run start
```

預設執行於 [http://localhost:3000](http://localhost:3000)。

啟動時會等待主要資料庫連線、email 唯一索引、TronClass 課程／任務的 partial unique indexes 及 Session Store 的連線與 TTL 索引完成，任一初始化失敗就停止啟動。若已有重複的 TronClass 識別鍵，索引建立失敗會阻止啟動，需先檢查並處理既有資料；程式不會自動刪除或合併資料。關閉時會先停止 HTTP 請求，再釋放主要資料庫與 Session Store 的兩個 client。

## 純前端模式（不啟動本機 API 或 MongoDB）

未設定 `MONGO_URI`、值為空字串或只有空白時，執行 `npm start` 會自動強制進入純前端模式，適用於所有 `NODE_ENV`。即使設定 `FRONTEND_ONLY=false` 也不會覆蓋此規則。啟動時會印出 `Mode: frontend-only`；有 URI 且未強制純前端時則印出 `Mode: full-stack`。

若已設定 `MONGO_URI`，仍可在 `.env` 設定 `FRONTEND_ONLY=true`，或使用以下指令只啟動前端：

```sh
# macOS / Linux
FRONTEND_ONLY=true npm start
```

```powershell
# Windows PowerShell
$env:FRONTEND_ONLY="true"
npm start
```

純前端模式沿用 Express 提供 `public/` 的 HTML、CSS 與 JavaScript，預設連接埠仍為 3000，可透過 `PORT` 調整。不需要 `SESSION_SECRET`，也不會載入本機 API routes、Session Store、MongoDB client 或初始化索引；本機 API 與 `/docs/` 請求回傳 404。這個模式不會自動轉送 API 請求。

若其他前端功能已串接 Render API，仍可沿用該串接，但須由該功能設定遠端 API 網址，並確認後端的 CORS、來源驗證及登入 Cookie 設定相容；相對路徑 API 不會自動改連 Render。

要恢復完整後端，請提供有效的 `MONGO_URI`、`SESSION_SECRET` 等設定，移除 `FRONTEND_ONLY=true` 並重新啟動。已提供但無效或無法連線的 URI 仍會讓完整模式啟動失敗，不會靜默降級。

## API 文件

啟動後開啟 [Swagger UI](http://localhost:3000/docs/)，以 User、Course、Task、Preference、Import 五組呈現全部 15 個端點。
完整 OpenAPI 規格位於 [openapi.json](http://localhost:3000/docs/openapi.json)。

使用 Try it out 時，先呼叫 `/login/` 登入，再操作其他端點；瀏覽器會自動保存及攜帶同源的 `session` Cookie，無須手動在 Authorize 輸入。
註冊不會自動登入；建立任務前，先建立課程並使用回傳的 `course_id`。

`POST /login/`、`POST /logout/` 與 `POST /import/tronclass` 必須攜帶符合伺服器 `APP_ORIGIN` 的 `Origin` header；設定 `ALLOW_ORIGIN_LOCAL=true` 時，也接受 `http://localhost:3000`。僅在未提供 `Origin` 時，才改以 `Referer` URL 的 origin 驗證，適用相同的允許來源。若 `Origin` 已提供但無效或不符，即使 `Referer` 正確也會拒絕；兩者皆缺少同樣回傳 `403 invalid request origin`。瀏覽器會管理來源 header；使用 curl 等非瀏覽器客戶端時，須自行傳送，例如 `Origin: http://localhost:3000`。詳細規則見 Swagger UI 的 parameters 說明。

本機 curl 範例（請先註冊範例帳號；正式環境請將網址與 `Origin` 換成實際 HTTPS 網址及 `APP_ORIGIN`）：

```sh
# 登入並保存 Cookie
curl -c session.cookies -X POST 'http://localhost:3000/login/' -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' --data '{"email":"student@example.com","password":"example-password"}'

# 攜帶 Cookie 登出，並更新 Cookie 檔案
curl -b session.cookies -c session.cookies -X POST 'http://localhost:3000/logout/' -H 'Origin: http://localhost:3000'
```

文件由 `swagger-jsdoc` 組合 `docs/openapi/*.yaml`，並透過 `swagger-ui-express` 顯示。新增或修改路由時，同步更新對應 YAML；共用資料結構與錯誤回應放在 `schemas.yaml`。
文件路由不要求登入；Try it out 會實際讀寫 API 資料。正式環境的 Session Cookie 需要 HTTPS。

## TronClass 匯入

`POST /import/tronclass` 接受 `{ "items": [...] }` JSON，每筆包含 `id`、`course_id`、`course_name`、`title`、`end_time`、`type`，完整範例見 [Import API 規格](docs/openapi/import.yaml)。僅匯入 `homework`，不支援類型略過；未登入回傳 401。

- 每批最多 200 筆、JSON 最多 256 KiB；課程名稱與標題去除首尾空白後，分別最多 200、300 個 Unicode 字元。
- ID 必須是正的 JavaScript safe integer；日期必須有效、含秒及明確時區，最多三位小數秒，儲存為 UTC Date。
- 整批先驗證，無效欄位或識別鍵衝突回傳 400，且不寫入資料。同批相同課程 ID 的名稱不一致也會整批拒絕。
- 依登入會員及外部識別鍵建立課程與任務，不合併同名手動課程。重匯更新來源標題、截止時間及課程名稱，保留使用者描述；相同內容只更新 `syncedAt`。
- 已有任務的截止時間延後時，同時將 `notified` 重設為 `false`，讓新期限可再次提醒；期限相同或提前、僅修改標題或課程名稱時保留原狀態。
- 每筆課程及任務使用同一 Transaction；不同項目可分別提交。500 回應的 `partialImportPossible: true` 表示前面的項目可能已寫入，可重試整批。需要 replica set 或 sharded cluster。
- 匯入任務仍可修改課程與類型；因兩者屬於去重鍵，修改後重匯可建立原來源任務。刪除本地資料後重匯也可能重建；來源消失不會自動刪除本地資料。

手動驗證可在 Swagger UI 登入後，於 Import 群組送出範例：第一次應新增一個課程及一筆任務；再次送出應回傳 `tasksUnchanged: 1`。修改標題或日期後再送出應回傳 `tasksUpdated: 1`。

PoC 擴充功能預設使用 Render 的 [匯入預覽頁](https://deadline-radar-ls0q.onrender.com/import.html)，位於 `poc/tronclass/extension/`；另提供 `poc/tronclass/extension-localhost/` 供 localhost:3000 開發測試。擴充功能連動及測試步驟見 [PoC README](poc/tronclass/README.md)。目前預覽頁只接收及顯示資料，尚未呼叫匯入 API。

## Render 部署

正式環境請設定 `NODE_ENV=production`，並將 `APP_ORIGIN` 設為網站對外的 HTTPS origin（例如 `https://deadline-radar.onrender.com`，不含路徑），供登入、登出與匯入的來源檢查使用。

Render 在代理端終止 HTTPS，再透過 HTTP 轉送給 Express。在`production` 環境設定 `trust proxy=1`，信任最靠近應用程式的代理提供的 `X-Forwarded-Proto`，讓 HTTPS 登入能發出帶有 `Secure` 的 Session Cookie。
目前的設計為適用 Render 的部署環境，若換其他部署平臺，須依照流程再修改信任範圍。

## 測試

執行 `npm test` 可跑完整測試，涵蓋五組路由的正常流程、輸入驗證、未登入與跨帳號權限、密碼處理、截止時間、500 回應、刪課 Transaction rollback、TronClass 匯入與重試及啟動流程。

執行 `node --test test/proxy-login.test.js` 可驗證正式環境的 HTTPS 代理登入會發出 Secure Cookie，並能攜帶 Cookie 存取 `/user`；也涵蓋正式環境 HTTP 不發出 Cookie，以及本機 HTTP 登入。

執行 `npm run docs:check` 可驗證 OpenAPI 規格、全部 15 個端點的文件覆蓋、文件頁面與靜態資源，以及實際 HTTP／Cookie 登入登出流程。

預設測試使用隔離的記憶體資料庫替身與 Session MemoryStore，不讀取 `.env`，也不使用應用程式的 `MONGO_URI`。未設定 `TEST_MONGO_URI` 時，MongoDB 整合測試會標示為跳過。

執行 MongoDB 整合測試時，將 `TEST_MONGO_URI` 設為專用測試 replica set 或 sharded cluster 的連線字串，再執行 `npm run test:integration`。測試涵蓋真實唯一索引、TronClass 併發匯入、部分失敗重試及匯入／刪課競爭；會建立隨機命名的 `drt_<32 位十六進位 UUID>` 資料庫（共 36 bytes，符合 Atlas 免費叢集的 38 bytes 上限），結束後刪除。

2026/12/14 驗證結果：作者確認 MongoDB replica-set 整合測試已全數通過。

## LLM Usage
### Backend
+ API Routes 人工實作 user、task 後，由 LLM 重複生成其他功能的 CURD API 端點，再由人工審核
+ 由 LLM 檢查是否有可改善的程式流程，下列為已採納者
    + API Routes 中，輸入資料審核流程
    + 讓整個 Server 共用 MongoDB 的 client（額外人工查資料研究，LLM 負責修改 bin/www 部分）
    + 避免更新、刪除等 DB 操作的時間差，造成資料重複或遺失對應的情況，LLM 建議修改透過 Transaction() 實作
+ Swagger Docs
+ Test File

### 前後端整合
+ 掃描表單驗證標準不一的地方，並修正同步(人工Review)
