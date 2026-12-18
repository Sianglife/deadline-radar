var express = require('express');
var router = express.Router();

const auth = require('../lib/auth');
const checkExpectedAccount = require('../lib/check-expected-account');
const createError = require('http-errors');
const parseDeadline = require('../lib/deadline');
const { ObjectId } = require('mongodb');
const { mongo_db_name, client } = require('../lib/db');

// Task creation/moves require a replica set or sharded cluster, not standalone MongoDB.
// If course deletion commits first, retries reject the task write with 400;
// otherwise deletion includes the task after this transaction commits.
async function withCourseTaskWrite(courseId, owner, write) {
    const db = client.db(mongo_db_name);
    return client.withSession(session => session.withTransaction(async () => {
        // Bump an internal revision to conflict with course deletion. A read alone
        // can still see a stale course inside a transaction.
        const course = await db.collection('courses').updateOne({
            _id: courseId,
            owner: owner,
        }, { $inc: { _taskRevision: 1 } }, { session });

        if (course.matchedCount === 0) {
            throw createError(400, 'course_id not found');
        }

        return write(db.collection('tasks'), session);
    }));
}

router.get('/', auth, checkExpectedAccount, async (req, res) => {
    try {
        const tasks = client.db(mongo_db_name).collection('tasks');
        const taskData = await tasks.find({ owner: req.session.userId }).toArray();

        return res.json({
            message: 'success',
            tasks: taskData,
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: title, endTime, course_id, description (optional), type
router.post('/add', auth, checkExpectedAccount, async (req, res) => {
    const owner = req.session.userId;
    const body = req.body ?? {};
    const data = {};

    // validate required fields and field types
    for (const field of ['title', 'endTime', 'course_id', 'description', 'type']) {
        const value = body[field] ?? (field === 'description' ? '' : undefined);
        if (typeof value !== 'string' || (field !== 'description' && !value.trim())) {
            return res.status(400).json({
                message: `invalid ${field}`,
            });
        }

        data[field] = field === 'description' ? value : value.trim();
    }

    // validate task type
    if (!['homework', 'test'].includes(data.type)) {
        return res.status(400).json({
            message: 'invalid task type',
        });
    }

    // validate course_id
    if (!ObjectId.isValid(data.course_id)) {
        return res.status(400).json({
            message: 'invalid course_id',
        });
    }
    data.course_id = new ObjectId(data.course_id);

    // validate endTime
    const endTime = parseDeadline(data.endTime);
    if (endTime === null) {
        return res.status(400).json({
            message: 'invalid endTime',
        });
    }
    data.endTime = endTime;

    try {
        const result = await withCourseTaskWrite(data.course_id, owner, (tasks, session) => tasks.insertOne({
            ...data,
            owner: owner,
            createAt: new Date(),
            updateAt: null,
        }, { session }));

        return res.json({
            message: 'add task success',
            task_id: result.insertedId,
        });
    } catch (err) {
        if (err.status === 400) {
            return res.status(400).json({ message: 'course_id not found' });
        }
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: task_id
router.delete('/', auth, checkExpectedAccount, async (req, res) => {
    const task_id = req.body?.task_id;

    // validate task_id
    if (typeof task_id !== 'string' || !ObjectId.isValid(task_id)) {
        return res.status(400).json({
            message: 'invalid task_id'
        });
    }

    try {
        const tasks = client.db(mongo_db_name).collection('tasks');
        const result = await tasks.deleteOne({
            _id: new ObjectId(task_id),
            owner: req.session.userId,
        });

        if (result.deletedCount === 0) {
            return res.status(404).json({
                message: 'task not found'
            });
        }

        return res.json({
            message: 'delete task success'
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

// Fields: task_id and task fields to update
router.patch('/', auth, checkExpectedAccount, async (req, res) => {
    const task_id = req.body?.task_id;

    // validate task_id
    if (typeof task_id !== 'string' || !ObjectId.isValid(task_id)) {
        return res.status(400).json({
            message: 'invalid task_id'
        });
    }

    const body = req.body ?? {};
    const data = {};

    // validate supplied fields
    for (const field of ['title', 'endTime', 'course_id', 'description', 'type']) {
        if (body[field] === undefined) continue;

        const value = body[field] ?? (field === 'description' ? '' : undefined);
        if (typeof value !== 'string' || (field !== 'description' && !value.trim())) {
            return res.status(400).json({
                message: `invalid ${field}`,
            });
        }

        data[field] = field === 'description' ? value : value.trim();
    }

    // validate update is not empty
    if (Object.keys(data).length === 0) {
        return res.status(400).json({
            message: 'no task fields to update',
        });
    }

    // validate task type
    if (data.type !== undefined && !['homework', 'test'].includes(data.type)) {
        return res.status(400).json({
            message: 'invalid task type',
        });
    }

    // validate course_id
    if (data.course_id !== undefined) {
        if (!ObjectId.isValid(data.course_id)) {
            return res.status(400).json({
                message: 'invalid course_id',
            });
        }
        data.course_id = new ObjectId(data.course_id);
    }

    // validate endTime
    if (data.endTime !== undefined) {
        const endTime = parseDeadline(data.endTime);
        if (endTime === null) {
            return res.status(400).json({
                message: 'invalid endTime',
            });
        }
        data.endTime = endTime;
    }

    try {
        const updateTask = async (tasks, session) => {
            const result = await tasks.updateOne({
                _id: new ObjectId(task_id),
                owner: req.session.userId,
            }, {
                $set: {
                    ...data,
                    updateAt: new Date(),
                },
            }, { session });

            if (result.matchedCount === 0) {
                throw createError(404, 'task not found');
            }
        };

        if (data.course_id !== undefined) {
            await withCourseTaskWrite(data.course_id, req.session.userId, updateTask);
        } else {
            await updateTask(client.db(mongo_db_name).collection('tasks'));
        }

        return res.json({
            message: 'update task success'
        });
    } catch (err) {
        if (err.status === 400 || err.status === 404) {
            return res.status(err.status).json({
                message: err.status === 400 ? 'course_id not found' : 'task not found',
            });
        }
        console.error(err);
        return res.status(500).json({
            message: 'ServerError'
        });
    }
});

module.exports = router;
