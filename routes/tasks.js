var express = require('express');
var router = express.Router();

router.get('/', () => {
});

// Fields: title, subject, end-time, class-id, description, type
router.post('/add', () => {
});

// Fields: task_id
router.delete('/', () => {
});

// Fields: task_id and task fields to update
router.put('/', () => {
});

module.exports = router;
