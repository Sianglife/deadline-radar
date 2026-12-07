var express = require('express');
var router = express.Router();

// password hash
const bcrypt = require('bcrypt');
const crypto = require('node:crypto');

const client = require('../lib/db');
const db_name = process.env.MONGO_DB_NAME ?? 'db';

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
        const accounts = client.db(db_name).collection('accounts');

        // validate if user exists
        const existUserData = await accounts.findOne({
            email: email,
        });

        if (existUserData) {
            return res.status(400).json({
                message: "email already exists"
            });
        }

        // Hash Password
        const passwdHash = await bcrypt.hash(password, 12);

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
router.post('/login/', async (req, res) => {
    const email = req.body.email ?? '';
    const password = req.body.password ?? '';

    // validate input
    if (!(email && password)) {
        return res.status(400).json({
            message: 'input cannot be empty.',
        });
    }

    try {
        const accounts = client.db(db_name).collection('accounts');

        const userData = await accounts.findOne({
            email: email,
        })

        if (!userData) {
            return res.status(404).json({
                message: 'user not found',
            });
        }

        const isMatch = await bcrypt.compare(password, userData.passwdHash);
        if (isMatch) {
            // Issue Session
            req.session.userId = userData.email;
            req.session.isLogin = true;
            return res.json({
                message: 'success'
            })
        } else {
            return res.status(403).json({
                message: 'login failed'
            })
        }
    } catch (err) {
        return res.status(500).json({
            message: `Server Error: ${err}`
        });
    }
});

router.get('/logout/', (req, res) => {
    // clear session
    // res.clearCookie('connect.sid');
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({
                message: `logout failed: ${err}`
            });
        } else {            
            return res.json({
                message: 'logout success'
            });
        }
    })
});

module.exports = router;
