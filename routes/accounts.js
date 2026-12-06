var express = require('express');
var router = express.Router();

// Fields: email, password, name
router.post('/signup/', () => {
});

// Fields: email, password
router.post('/login/', () => {
});

router.get('/logout/', () => {
});

module.exports = router;
