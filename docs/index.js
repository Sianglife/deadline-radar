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
      description: '提供帳號、課程、任務與個人設定功能。註冊後請先登入，再建立課程與任務；瀏覽器會自動攜帶登入 Cookie。',
    },
    servers: [{ url: '/', description: '目前網站' }],
    tags: [
      { name: 'User', description: '帳號與登入狀態' },
      { name: 'Course', description: '課程的新增、查詢、修改與刪除' },
      { name: 'Task', description: '任務的新增、查詢、修改與刪除' },
      { name: 'Preference', description: '名稱與倒數設定' },
      { name: 'Import', description: '外部作業批次匯入' },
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
