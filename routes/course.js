var express = require('express');
var router = express.Router();

const auth = require('../lib/auth');
const createError = require('http-errors');
const { ObjectId } = require('mongodb');
const { mongo_db_name, client } = require('../lib/db');

// Older API clients do not send this header. Settings binds each request
// to the account that loaded the page, even when the session cookie changes.
function checkExpectedAccount(req, res, next) {
    const expected = req.headers['x-expected-user-email'];
    if (expected !== undefined && expected !== req.session.userId) {
        return res.status(409).json({ message: 'account changed, please reload' });
    }
    next();
}

router.get('/', auth, checkExpectedAccount, async (req, res) => {
    try {
        const courses = client.db(mongo_db_name).collection('courses');
        // The revision coordinates task writes and is not part of the public response.
        const courseData = await courses.find({ owner: req.session.userId }, {
            projection: { _taskRevision: 0 },
        }).toArray();

        return res.json({
            message: 'success',
            courses: courseData,
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: course_name, expected_user_email
router.post('/new/', auth, async (req, res) => {
    const body = req.body ?? {};
    const course_name = body.course_name;

    // validate course_name
    if (typeof course_name !== 'string' || !course_name.trim()) {
        return res.status(400).json({
            message: 'invalid course_name'
        });
    }

    const expectedUserEmail = req.body?.expected_user_email;
    if(typeof expectedUserEmail !== 'string' || expectedUserEmail !== req.session.userId){
        return res.status(409).json({
            message: 'account changed, please reload'
        });
    }

    try {
        const courses = client.db(mongo_db_name).collection('courses');
        const result = await courses.insertOne({
            name: course_name.trim(),
            owner: req.session.userId,
            createAt: new Date(),
            updateAt: null,
        });

        return res.json({
            message: 'add course success',
            course_id: result.insertedId,
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: course_id
router.delete('/', auth, checkExpectedAccount, async (req, res) => {
    const course_id = req.body?.course_id;

    // validate course_id
    if (typeof course_id !== 'string' || !ObjectId.isValid(course_id)) {
        return res.status(400).json({
            message: 'invalid course_id'
        });
    }

    try {
        const db = client.db(mongo_db_name);
        const courseId = new ObjectId(course_id);
        const owner = req.session.userId;

        // Transactions require a replica set or sharded cluster. Deleting the parent
        // first conflicts with task creation/moves before cleaning up their tasks.
        await client.withSession(async (session) => {
            await session.withTransaction(async () => {
                const result = await db.collection('courses').deleteOne({
                    _id: courseId,
                    owner: owner,
                }, { session });

                if (result.deletedCount === 0) {
                    throw createError(404, 'course not found');
                }

                await db.collection('tasks').deleteMany({
                    course_id: courseId,
                    owner: owner,
                }, { session });
            });
        });

        // Respond only after the transaction has committed.
        return res.json({
            message: 'delete course success'
        });
    } catch (err) {
        if (err.status === 404) {
            return res.status(404).json({
                message: 'course not found'
            });
        }

        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: course_id, course_name
router.patch('/', auth, checkExpectedAccount, async (req, res) => {
    const body = req.body ?? {};
    const course_id = body.course_id;
    const course_name = body.course_name;

    // validate course_id
    if (typeof course_id !== 'string' || !ObjectId.isValid(course_id)) {
        return res.status(400).json({
            message: 'invalid course_id'
        });
    }

    // validate course_name
    if (typeof course_name !== 'string' || !course_name.trim()) {
        return res.status(400).json({
            message: 'invalid course_name'
        });
    }

    try {
        const courses = client.db(mongo_db_name).collection('courses');
        const result = await courses.updateOne({
            _id: new ObjectId(course_id),
            owner: req.session.userId,
        }, {
            $set: {
                name: course_name.trim(),
                updateAt: new Date(),
            },
        });

        if (result.matchedCount === 0) {
            return res.status(404).json({
                message: 'course not found'
            });
        }

        return res.json({
            message: 'update course success'
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

module.exports = router;
