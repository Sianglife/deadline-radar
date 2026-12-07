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
        const passwdHash = await bcrypt.hash(password, 12);

        await client.connect();

        const accounts = client.db(db_name).collection('accounts');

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
    } finally {
        await client.close();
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
        await client.connect();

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
            const sessionToken = crypto.randomBytes(32).toString('hex');
            const sessionDuration = 24 * 60 * 60 * 1000;
            await client.db(db_name).collection('sessions').insertOne({
                tokenHash: crypto.createHash('sha256').update(sessionToken).digest('hex'),
                userId: userData._id,
                createdAt: new Date(),
                expiresAt: new Date(Date.now() + sessionDuration),
            });
            res.cookie('session', sessionToken, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: sessionDuration,
                path: '/',
            });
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
    } finally {
        await client.close();
    }
});

router.get('/logout/', () => {
});

module.exports = router;
