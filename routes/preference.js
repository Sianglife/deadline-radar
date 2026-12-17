var express = require('express');
const auth = require('../lib/auth');
var router = express.Router();

const { mongo_db_name, client } = require('../lib/db');

// Fields: new_countdown, expected_user_email
router.post('/countdown/', auth, async (req, res) => {
    const body = req.body ?? {};
    const new_countdown = body.new_countdown;

    // validate new_countdown type and required value
    if ((typeof new_countdown !== 'number' && typeof new_countdown !== 'string') ||
        (typeof new_countdown === 'string' && !new_countdown.trim())) {
        return res.status(400).json({
            message: 'invalid new_countdown'
        });
    }

    // validate reminder days are an integer from 0 to 7
    const countdown = Number(new_countdown);
    if (!Number.isSafeInteger(countdown) || countdown < 0 || countdown > 7) {
        return res.status(400).json({
            message: 'invalid new_countdown'
        });
    }

    const expectedUserEmail = body.expected_user_email;

    if(typeof expectedUserEmail !== 'string' || expectedUserEmail !== req.session.userId){
        return res.status(409).json({
            message: 'account changed, please reload'
        });
    }

    try {
        const users = client.db(mongo_db_name).collection('users');
        const result = await users.updateOne({
            email: req.session.userId,
        }, {
            $set: {
                preference: countdown,
                updateAt: new Date(),
            },
        });

        if (result.matchedCount === 0) {
            return res.status(404).json({
                message: 'user not found'
            });
        }

        return res.json({
            message: 'update countdown success'
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: new_name, expected_user_email
router.post('/name/', auth, async (req, res) => {
    const body = req.body ?? {};
    const new_name = body.new_name;

    // validate new_name
    if (typeof new_name !== 'string' || !new_name.trim()) {
        return res.status(400).json({
            message: 'invalid new_name'
        });
    }

    const expectedUserEmail = body.expected_user_email;
    if (typeof expectedUserEmail !== 'string' || expectedUserEmail !== req.session.userId) {
        return res.status(409).json({
            message: 'account changed, please reload'
        });
    }

    try {
        const users = client.db(mongo_db_name).collection('users');
        const result = await users.updateOne({
            email: req.session.userId,
        }, {
            $set: {
                name: new_name.trim(),
                updateAt: new Date(),
            },
        });

        if (result.matchedCount === 0) {
            return res.status(404).json({
                message: 'user not found'
            });
        }

        return res.json({
            message: 'update name success'
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

module.exports = router;
