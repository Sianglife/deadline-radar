var express = require('express');
var router = express.Router();

// password hash
const bcrypt = require('bcrypt');

const client = require('../lib/db');

// Fields: email, password, name, preference
router.post('/signup/', async (req, res) => {
    const email = req.body.email ?? '';
    const password = req.body.password ?? '';
    const name = req.body.name ?? '';
    const preference = req.body.preference ?? '';

    // validate input
    if (!(email && password && name && preference)) {
        return res.status(400).json({
            message: 'input cannot be empty.',
        });
    }

    try {
        const passwdHash = await bcrypt.hash(password, 12);

        await client.connect();

        const accounts = client.db('db').collection('accounts');

        await accounts.insertOne({
            name: name,
            email: email,
            passwdHash: passwdHash,
            preference: preference,
            createdAt: new Date(),
            updateAt: null,
        });

        return res.json({
            message: 'success'
        });

    } catch (err) {
        return res.status(500).json({
            message: `Server Error: ${err}`
        });
    }
    



});

// Fields: email, password
router.post('/login/', () => {
});

router.get('/logout/', () => {
});

module.exports = router;
