# deadline-radar


## 執行
```
npm run start
```

跑在localhost:3000

刪除課程與其所屬任務會使用 MongoDB 交易，需要支援交易的 replica set 或 sharded cluster；standalone 部署不支援。

## API 文件

啟動後開啟 [Swagger UI](http://localhost:3000/docs/)，以 User、Course、Task、Preference 四組呈現全部 14 個端點。
完整 OpenAPI 規格位於 [openapi.json](http://localhost:3000/docs/openapi.json)。

使用 Try it out 時，先呼叫 `/login/` 登入，再操作其他端點；瀏覽器會自動保存及攜帶同源的 `session` Cookie，無須手動在 Authorize 輸入。
註冊不會自動登入；建立任務前，先建立課程並使用回傳的 `course_id`。

文件由 `swagger-jsdoc` 組合 `docs/openapi/*.yaml`，並透過 `swagger-ui-express` 顯示。新增或修改路由時，同步更新對應 YAML；共用資料結構與錯誤回應放在 `schemas.yaml`。
文件路由不要求登入；Try it out 會實際讀寫 API 資料。正式環境的 Session Cookie 需要 HTTPS。

執行 `npm run docs:check` 可驗證 OpenAPI 規格、路由覆蓋、文件頁面與靜態資源，以及使用隔離資料的登入／登出 Session 流程；檢查不會連線或修改實際 MongoDB。

## LLM Usage
### Backend
+ API Routes 人工實作 user、task 後，由 LLM 重複生成其他功能的 CURD API 端點，再由人工審核
+ 由 LLM 檢查是否有可改善的程式流程，下列為已採納者
    + API Routes 中，輸入資料審核流程
    + 讓整個 Server 共用 MongoDB 的 client（額外人工查資料研究，LLM 負責修改 bin/www 部分）
    + 避免更新、刪除等 DB 操作的時間差，造成資料重複或遺失對應的情況，LLM 建議修改透過 Transaction() 實作
+ Swagger Docs
