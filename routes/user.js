var express = require('express');
var router = express.Router();

// password hash
const bcrypt = require('bcrypt');

const { mongo_db_name, client } = require('../lib/db');
const auth = require('../lib/auth');
const { isValidEmail } = require('../public/javascripts/account-validation');
const requireOrigin = require('../lib/request-origin');

// Compare against configuration, not untrusted Host/forwarded headers.
// Production must set APP_ORIGIN; local development defaults to localhost:3000.
const accountOrigin = requireOrigin(process.env.APP_ORIGIN ??
    (process.env.NODE_ENV === 'production' ? undefined : 'http://localhost:3000'),
    process.env.ALLOW_ORIGIN_LOCAL === 'true');

// Fields: email, password, name, preference
router.post('/signup/', async (req, res) => {
    if (req.session?.isLogin) {
        return res.status(401).json({
            message: 'Cannot signup when logged in'
        });
    }
    const body = req.body ?? {};
    const data = {};

    // validate required fields and field types
    for (const field of ['email', 'password', 'name', 'preference']) {
        const value = body[field];
        if (field === 'preference' && typeof value === 'number' && Number.isFinite(value)) {
            data[field] = value;
            continue;
        }

        if (typeof value !== 'string' || !value.trim()) {
            return res.status(400).json({
                message: `invalid ${field}`,
            });
        }

        data[field] = field === 'password' ? value : value.trim();
    }
    
    const { email, password, name, preference } = data;

    if (!isValidEmail(email)) {
        return res.status(400).json({ message: 'invalid email' });
    }
    
    // check if password over size
    if (Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).json({
            message: 'password must not exceed 72 UTF-8 bytes'
        });
    }

    // validate reminder days are an integer from 0 to 7
    const countdown = Number(preference);
    if (!Number.isSafeInteger(countdown) || countdown < 0 || countdown > 7) {
        return res.status(400).json({
            message: 'invalid preference'
        });
    }

    try {
        const users = client.db(mongo_db_name).collection('users');

        // validate if user exists
        const existUserData = await users.findOne({
            email: email,
        });

        if (existUserData) {
            return res.status(400).json({
                message: "email already exists"
            });
        }

        // Hash Password
        const passwdHash = await bcrypt.hash(password, 12);

        await users.insertOne({
            name: name,
            email: email,
            passwdHash: passwdHash,
            preference: countdown,
            createdAt: new Date(),
            updateAt: null,
        });

        return res.json({
            message: 'success'
        });

    } catch (err) {
        // Email conflict from mongoDB index
        if (err.code === 11000) {
            return res.status(400).json({
                message: 'email already exists'
            });
        }
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: email, password
router.post('/login/', accountOrigin, async (req, res) => {
    if (req.session?.isLogin) {
        return res.status(401).json({
            message: 'Cannot login again when logged in'
        });
    }
    const body = req.body ?? {};
    const data = {};

    // validate required fields and field types
    for (const field of ['email', 'password']) {
        const value = body[field];
        if (typeof value !== 'string' || !value.trim()) {
            return res.status(400).json({
                message: `invalid ${field}`,
            });
        }

        data[field] = field === 'password' ? value : value.trim();
    }

    
    const { email, password } = data;

    if (!isValidEmail(email)) {
        return res.status(400).json({ message: 'invalid email' });
    }

    // check if password over size
    if (Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).json({
            message: 'password must not exceed 72 UTF-8 bytes'
        });
    }

    try {
        const users = client.db(mongo_db_name).collection('users');

        const userData = await users.findOne({
            email: email,
        })

        if (!userData) {
            return res.status(403).json({
                message: 'login failed',
            });
        }

        const isMatch = await bcrypt.compare(password, userData.passwdHash);
        if (isMatch) {
            try {
                // Replace the anonymous session before granting account access.
                await new Promise((resolve, reject) => {
                    req.session.regenerate(err => {
                        if (err) return reject(err);
                        resolve();
                    });
                });
                req.session.userId = userData.email;
                req.session.isLogin = true;
                await new Promise((resolve, reject) => {
                    req.session.save(err => {
                        if (err) return reject(err);
                        resolve();
                    });
                });
            } catch (err) {
                // Do not issue a cookie or implicitly save a failed login.
                req.session = null;
                throw err;
            }
            return res.json({
                message: 'success'
            })
        } else {
            return res.status(403).json({
                message: 'login failed'
            })
        }
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

router.post('/logout/', accountOrigin, (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error(err);
            return res.status(500).json({
                message: 'ServerError'
            });
        } else {
            // Match the session cookie configured in app.js; omit maxAge/expires.
            res.clearCookie('session', {
                path: '/',
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
            });
            return res.json({
                message: 'logout success'
            });
        }
    })
});

router.get('/user', auth, async (req, res) => {
    const user = req.session.userId;
    try {
        const users = client.db(mongo_db_name).collection('users');

        const userData = await users.findOne({
            email: user
        },{ projection: {
            _id: 0,
            name: 1,
            email: 1,
            preference: 1,
            createdAt: 1,
            updateAt: 1
        }});

        return res.json({
            message: 'OK',
            userData: userData
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
})

module.exports = router;
