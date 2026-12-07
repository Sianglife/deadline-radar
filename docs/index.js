const express = require('express');
const path = require('path');
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');
const { version } = require('../package.json');

const specification = swaggerJsdoc({
  failOnErrors: true,
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Deadline Radar API',
      version,
      description: [
        '提供帳號、課程、任務及使用者設定的 API。',
        '使用方式：註冊帳號後，呼叫 `/login/` 登入。新增任務前，請先建立課程。',
        '文件頁與 API 使用相同來源。登入後，瀏覽器會自動保存並傳送 `session` Cookie。',
      ].join('\n\n'),
    },
    servers: [{ url: '/', description: '目前網站' }],
    tags: [
      { name: 'User', description: '帳號與登入狀態' },
      { name: 'Course', description: '課程的新增、查詢、修改與刪除' },
      { name: 'Task', description: '任務的新增、查詢、修改與刪除' },
      { name: 'Preference', description: '名稱與倒數設定' },
    ],
    security: [{ cookieAuth: [] }],
  },
  apis: [path.join(__dirname, 'openapi', '*.yaml').replace(/\\/g, '/')],
});

const router = express.Router();
router.get('/openapi.json', (req, res) => res.json(specification));
router.use('/', swaggerUi.serve, swaggerUi.setup(null, {
  customSiteTitle: 'Deadline Radar API 文件',
  swaggerOptions: {
    url: '/docs/openapi.json',
    withCredentials: true,
    validatorUrl: null,
    deepLinking: true,
    filter: true,
    displayRequestDuration: true,
  },
}));

module.exports = router;
