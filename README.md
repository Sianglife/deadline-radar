# Deadline Radar

**智慧學業整合與死線預警平台**

學生常需同時追蹤不同課程的作業與考試。Deadline Radar 將這些期限集中在日曆與任務清單，透過倒數天數及顏色提示協助安排學習進度，並利用 Chrome Extension 擷取 TronClass 的待辦作業，減少手動輸入資料的負擔。

## 線上展示

- [Deadline Radar 展示網站](https://deadline-radar-ls0q.onrender.com/)
- [Swagger UI — API 文件](https://deadline-radar-ls0q.onrender.com/docs/)

Render 首次載入可能需要較長時間。以下為 v1.0 的功能及期末驗收成果。

## 功能與整合進度

| 功能 | 目前狀態 |
| --- | --- |
| 會員註冊與登入 | 註冊、登入、登出與個人資料頁已串接 API，使用 Session 管理登入狀態。 |
| 日曆 | 從 API 讀取登入使用者的任務，依台灣日期顯示於月曆。 |
| 課程、作業及考試管理 | 設定與任務頁已串接課程、任務 CRUD API，支援新增、查詢、修改及刪除。 |
| 期限預警 | 設定頁可儲存 0–7 天預警設定，任務頁讀取使用者偏好並顯示倒數、逾期文字及顏色提示。 |
| TronClass 作業匯入 | Extension 傳遞作業至正式匯入頁，使用者確認登入帳號及預覽內容後，由頁面呼叫 Import API 並顯示結果。 |
| 課程識別資訊 | Render 與 localhost Extension v0.4.0 均支援學年度、學期及系級班別的名稱組合。 |

以上以 `main@b8256ba` 為基準，包含已合併的前端 API 整合、Extension v0.4.0、匯入頁及日曆功能。期末版本見 [v1.0 Release](https://github.com/Sianglife/deadline-radar/releases/tag/v1.0)。

期限預警採用網頁倒數及顏色提示。原規劃的 Email 通知及每日排程已取消，系統也沒有背景自動同步 TronClass。

## 操作畫面

### 行事曆與期限預警
![行事曆首頁](docs/images/calendar.png)

### 作業與考試管理
![任務管理](docs/images/tasks.png)

### 個人設定與課程管理
![個人設定與課程管理頁面](docs/images/settings.png)

### TronClass 作業匯入
![TronClass Extension](docs/images/tronclass-extension.png)

![TronClass 匯入預覽頁](docs/images/import-preview.png)


## 技術選型

| 層級 | 技術 |
| --- | --- |
| 前端 | HTML、CSS、原生 JavaScript |
| 後端 | Node.js、Express REST API |
| 資料庫 | MongoDB Atlas、MongoDB Native Driver |
| 身分驗證 | express-session、connect-mongo、bcrypt |
| TronClass 介接 | Chrome Extension Manifest V3 |
| 部署 | Render |
| API 文件 | Swagger UI、OpenAPI |
| 測試 | Node.js Test Runner |

## 系統架構

```mermaid
flowchart LR
    EXT[Chrome Extension] -->|同源 API 查詢| TC[TronClass]
    EXT -->|作業預覽資料| WEB[Deadline Radar 網頁]
    WEB -->|REST API| APP[Render 上的 Express]
    APP -->|靜態網頁與 API 回應| WEB
    APP --> DB[(MongoDB Atlas)]
```

Express 同時提供靜態網頁與 API，MongoDB 儲存會員、課程、任務及 Session 資料。日曆、任務、設定及匯入頁透過 REST API 讀寫登入使用者的資料。詳細模組、資料流程及關聯見[系統架構](docs/architecture.md)。

## 專案目錄

| 路徑 | 用途 |
| --- | --- |
| `app.js`、`bin/www` | Express 設定、初始化及啟動 |
| `routes/`、`lib/` | API、驗證、資料庫及匯入邏輯 |
| `public/` | 網頁、樣式與瀏覽器 JavaScript |
| `data/` | 使用者、課程與任務的範例資料 |
| `poc/tronclass/` | Render 版與 localhost 版 Extension |
| `test/`、`test-support/` | 測試與測試支援程式 |
| `docs/` | 架構、資料設計、研究紀錄及 OpenAPI |

## 安裝與啟動

### 環境需求

- Node.js 22.19.0 以上及 npm。
- 支援 Transaction 的 MongoDB replica set 或 sharded cluster；standalone MongoDB 無法支援相關操作。
- Google Chrome（使用 Extension 時）。

### 本機設定

在專案根目錄安裝依賴：

```sh
npm ci
```

將 [.env.sample](.env.sample) 複製為 `.env`，並依下表設定。Windows PowerShell 可執行 `Copy-Item .env.sample .env`（已有 `.env` 時請勿覆蓋）。

| 變數 | 用途 |
| --- | --- |
| `MONGO_URI` | 必填，專用開發 MongoDB 連線字串 |
| `SESSION_SECRET` | 必填，用於簽署 Session Cookie 的固定隨機密鑰 |
| `MONGO_DB_NAME` | 應用資料庫名稱，預設 `deadline_radar`；Session 存於 `session.sessions` |
| `APP_ORIGIN` | 受信任的網站 origin，不含路徑；開發預設 `http://localhost:3000`，正式環境必填 |
| `ALLOW_ORIGIN_LOCAL` | 設為 `true` 時額外允許 `http://localhost:3000`，預設停用 |
| `PORT` | 選填，預設 `3000` |

產生密鑰，將輸出填入 `.env` 的 `SESSION_SECRET`，後續啟動沿用同一值：

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

請勿提交 `.env`、真實連線字串或密鑰，也不要使用正式資料庫進行開發測試。

```sh
npm start
```

開啟 [http://localhost:3000](http://localhost:3000)。應用程式須等待主要資料庫、必要索引及 Session Store 就緒才會開始監聽；初始化失敗時停止啟動。若既有資料違反唯一索引，需先檢查資料，程式不會自動刪除或合併。

正式部署須設定 `NODE_ENV=production`，並將 `APP_ORIGIN` 設為實際對外 HTTPS origin。代理與 Cookie 設定見[系統架構](docs/architecture.md#8-部署架構)。

## TronClass Extension

1. 開啟 `chrome://extensions/`，啟用開發人員模式。
2. 選擇「載入未封裝項目」，依使用環境選擇資料夾。
3. 在已登入的海大 TronClass 分頁開啟 Extension，點選「取得待辦事項」。
4. 核對作業清單、課程名稱及截止時間；若課程資訊不完整，先確認課名覆寫風險。
5. 若畫面顯示課程資訊缺漏警告，勾選「我已核對課名，同意繼續傳送」後點擊「匯入 Deadline Radar」；資料完整時直接點擊即可。
6. 在預覽頁核對登入帳號及資料，點擊「確認匯入」才會送出 Import API 並寫入資料庫。

| 版本 | 載入資料夾 | 預覽目的地 |
| --- | --- | --- |
| Render | `poc/tronclass/extension/` | [Render 預覽頁](https://deadline-radar-ls0q.onrender.com/import.html) |
| localhost | `poc/tronclass/extension-localhost/` | [本機預覽頁](http://localhost:3000/import.html) |

v0.4.0 會補充可取得的課程資訊，例如「資料庫系統（115-1 資工3B）」，並以課名、作業標題及台灣時間三層顯示。擷取範圍限於 TronClass 待辦 API 回傳的 `homework`，不包含完整修課紀錄或所有歷史作業。

Render 首次跳轉可能較慢。交接等待上限為 60 秒，期間請保持 Extension popup 開啟；若逾時，待網站載入完成後重新操作。詳細步驟見 [TronClass PoC](poc/tronclass/README.md)。預覽頁會顯示目前登入帳號；確認後送出匯入請求，並顯示新增、更新、未變更及略過筆數。若登入已過期或帳號變更，須重新確認。

## API 文件摘要

完整 Request、Response、錯誤代碼及範例由 OpenAPI 維護：

- [線上 Swagger UI](https://deadline-radar-ls0q.onrender.com/docs/)／[本機 Swagger UI](http://localhost:3000/docs/)
- [OpenAPI 原始規格](docs/openapi/)／[本機合併後的 JSON 規格](http://localhost:3000/docs/openapi.json)

| HTTP Method | Endpoint | 功能說明 | 需要登入 |
| --- | --- | --- | --- |
| POST | `/signup/` | 註冊帳號 | 否 |
| POST | `/login/` | 驗證帳密並建立登入 Session | 否 |
| POST | `/logout/` | 清除登入 Session | 否 |
| GET | `/user` | 查詢目前使用者資料 | 是 |
| GET | `/course/` | 查詢課程 | 是 |
| POST | `/course/new/` | 新增課程 | 是 |
| PATCH | `/course/` | 修改課名 | 是 |
| DELETE | `/course/` | 刪除課程及所屬任務 | 是 |
| GET | `/task/` | 查詢任務 | 是 |
| POST | `/task/add` | 新增作業或考試 | 是 |
| PATCH | `/task/` | 修改任務 | 是 |
| DELETE | `/task/` | 刪除任務 | 是 |
| POST | `/prefer/countdown/` | 修改預警天數 | 是 |
| POST | `/prefer/name/` | 修改使用者名稱 | 是 |
| POST | `/import/tronclass` | 匯入 TronClass 作業 | 是 |

註冊不會自動登入。使用 Swagger UI 的 Try it out 時，先登入再操作受保護端點，瀏覽器會自動攜帶同源 Session Cookie；建立任務前須先取得有效課程 ID。Try it out 會實際讀寫資料，請使用開發環境。

登入、登出及匯入須通過 `Origin` 驗證；僅在缺少 `Origin` 時才檢查 `Referer` 的 origin。非瀏覽器客戶端須自行提供受信任來源，例如 `Origin: http://localhost:3000`。詳細規則見 Swagger UI。新增或修改路由時應同步更新 `docs/openapi/*.yaml`。

目前共 15 個 API 端點。新增課程及修改個人設定須在 Body 附上 `expected_user_email`；課程查詢／修改／刪除、任務 CRUD 及匯入可在 Header 附上 `X-Expected-User-Email`。帳號不符時回傳 `409`，詳細規則見[資料庫設計](docs/data-schema.md)。

### TronClass Import API

`POST /import/tronclass` 接受 `{ "items": [...] }`，每筆作業包含 `id`、`course_id`、`course_name`、`title`、`end_time`、`type`。

- 預覽頁送出 `X-Expected-User-Email`，後端與 Session 帳號比對，不符時回傳 `409` 並拒絕寫入；其他 API 客戶端可省略此 Header。
- 每批最多 200 筆，JSON 最多 256 KiB。課名與標題去除首尾空白後分別最多 200、300 個 Unicode 字元。
- Extension 只傳送 `homework`；API 略過其他非空字串類型並計入 `tasksSkipped`。無效必要欄位或批次識別鍵衝突會拒絕整批。
- 依會員與來源識別鍵新增或更新資料，不合併同名手動課程；重匯保留使用者描述，來源消失不會自動刪除本地資料。
- 每筆課程及任務使用 Transaction。批次中途失敗可能已有部分資料寫入，可重試整批。刪除或變更匯入任務的課程、類型後重匯，可能重建原來源任務。

完整規格見 [Import API](docs/openapi/import.yaml) 及 [TronClass 資料對應](docs/tronclass-mapping.md)。

## 測試

```sh
npm test
npm run docs:check
node --test test/tronclass-extension.test.js
```

v1.0 本機自動化測試紀錄：`npm test` 共 261 項，**260 通過、0 失敗、1 跳過**；`npm run docs:check` 共 11 項通過。預設測試使用隔離的資料庫替身與 Session MemoryStore，不使用應用程式的 `MONGO_URI`。

跳過項目為真實 MongoDB replica-set 整合測試。設定專用測試叢集的 `TEST_MONGO_URI` 後，可執行 `npm run test:integration`；測試會建立並清理獨立測試資料庫。2026/12/14 的真實 MongoDB 整合測試已全數通過；上述 261 項測試紀錄未包含該次整合測試。

Render 與 localhost 的 Extension v0.4.0 均已實測成功交接 11 筆作業；阻擋學期 API 時仍保留作業並顯示降級警告。團隊已完成 v1.0 預定功能測試與人工驗收，涵蓋會員、課程、任務、日曆、TronClass 匯入、Import API 至 MongoDB 寫入及 Render 部署環境的整合流程。

## 相關文件

- [系統架構](docs/architecture.md)
- [資料庫設計](docs/data-schema.md)
- [TronClass 研究紀錄](docs/tronclass-research.md)
- [TronClass 資料對應](docs/tronclass-mapping.md)
- [Extension 操作說明](poc/tronclass/README.md)

## 團隊分工

| GitHub 帳號 | 主要分工 |
| --- | --- |
| `Sianglife` | 後端、API、部署與整合 |
| `tong010303` | 前端介面及操作功能 |
| `tzuyu812` | 資料設計、Sample Data、TronClass 整合與技術文件 |

## AI 輔助開發

### 後端開發

- 人工實作 user、task API Routes，再由 LLM 協助產生其他 CRUD 端點，並由人工審核。
- LLM 協助檢查輸入驗證及程式流程，提出 MongoDB Client 共用與 Transaction 等改善方案；組員另行查閱資料，並由 LLM 協助修改 `bin/www` 等相關實作。
- 協助撰寫 Swagger API 規格及測試程式。
- 協助處理未登入的 redirect handler
- 輔助解決 merge conflict

### TronClass 整合與資料設計

- 使用 ChatGPT 與 Codex 協助資料模型規劃、介接方案比較、Extension 開發、除錯及自動化測試。
- 由人工使用瀏覽器 DevTools 確認 TronClass API 回應，並進行 Render、localhost 及 API 失敗情境的實機測試。
- 協助整理研究紀錄、資料對應及系統架構文件。

### 前後端整合與審查

- 使用 LLM 檢查前後端表單驗證規則不一致的情況，協助修正並經人工 Review。
- 使用 AI 協助 PR 審查、辨識潛在問題及整理修改建議。

AI 產出的設計與程式修改須經組員審查、自動化測試及必要的人工實機驗證；尚未驗證的項目不列為已完成。

### 前端開發

- 協助前端 API 串接與功能實作，包含註冊、登入、登出、使用者資料、課程 CRUD、個人設定及任務管理。
- 協助處理 API 錯誤、網路異常、登入狀態及跨分頁帳號變更等問題，並改善前端操作流程。
- 協助處理任務截止時間的台灣時區轉換、顯示與編輯，以及響應式版面調整。
- 協助撰寫及調整前端自動化測試、分析測試失敗原因，並由人工確認修正結果。
