const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { MongoClient } = require('mongodb');
const { alice, bob, fixture, ObjectId } = require('../test-support/fixture');

test('MongoDB replica-set integration', { skip: !process.env.TEST_MONGO_URI, timeout: 30000 }, async t => {
    // Deliberately do not load .env or use the application's MONGO_URI/database.
    const client = new MongoClient(process.env.TEST_MONGO_URI, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000 });
    const name = `deadline_radar_test_${randomUUID().replaceAll('-', '')}`;
    let db;
    t.after(async () => {
        try {
            if (db) {
                assert.match(name, /^deadline_radar_test_[a-f0-9]{32}$/);
                await db.dropDatabase();
            }
        } finally {
            await client.close();
        }
    });
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    assert.ok(hello.setName || hello.msg === 'isdbgrid', 'TEST_MONGO_URI must point to a replica set or sharded cluster');
    db = client.db(name);
    await db.collection('users').createIndex({ email: 1 }, { unique: true });
    const connection = { client, mongo_db_name: name };

    await t.test('real transactions cascade course deletion and preserve another owner\'s data', async () => {
        const own = new ObjectId(), foreign = new ObjectId();
        await db.collection('courses').insertMany([{ _id: own, owner: alice }, { _id: foreign, owner: bob }]);
        await db.collection('tasks').insertMany([
            { course_id: own, owner: alice }, { course_id: own, owner: alice }, { course_id: foreign, owner: bob },
        ]);
        const h = fixture(undefined, {}, connection);
        const res = await h.request('course', 'delete', '/', { course_id: String(own) });
        assert.equal(res.statusCode, 200);
        assert.equal(await db.collection('courses').countDocuments({ _id: own }), 0);
        assert.equal(await db.collection('tasks').countDocuments({ course_id: own }), 0);
        assert.equal(await db.collection('courses').countDocuments({ _id: foreign }), 1);
        assert.equal(await db.collection('tasks').countDocuments({ course_id: foreign }), 1);
    });

    await t.test('real MongoDB rolls back the course deletion when task cleanup throws', async () => {
        const own = new ObjectId();
        await db.collection('courses').insertOne({ _id: own, owner: alice });
        await db.collection('tasks').insertOne({ course_id: own, owner: alice });
        const error = new Error('simulated cleanup failure inside real transaction');
        const failingClient = {
            withSession: callback => client.withSession(callback),
            db: dbName => ({
                collection: collection => collection === 'tasks'
                    ? { async deleteMany() { throw error; } }
                    : client.db(dbName).collection(collection),
            }),
        };
        const h = fixture(undefined, {}, { client: failingClient, mongo_db_name: name });
        const failed = await h.request('course', 'delete', '/', { course_id: String(own) });
        assert.equal(failed.statusCode, 500);
        assert.deepEqual(failed.body, { message: 'ServerError' });
        assert.deepEqual(h.logs, [[error]]);
        assert.equal(await db.collection('courses').countDocuments({ _id: own }), 1);
        assert.equal(await db.collection('tasks').countDocuments({ course_id: own }), 1);
        const retry = await fixture(undefined, {}, connection).request('course', 'delete', '/', { course_id: String(own) });
        assert.equal(retry.statusCode, 200);
        assert.equal(await db.collection('tasks').countDocuments({ course_id: own }), 0);
    });

    await t.test('the real unique index rejects a concurrent duplicate signup', async () => {
        const h = fixture(undefined, {}, connection);
        const body = { email: alice, name: 'Alice', password: 'integration-password', preference: 3 };
        const results = await Promise.all([
            h.request('user', 'post', '/signup/', body, {}),
            h.request('user', 'post', '/signup/', body, {}),
        ]);
        assert.deepEqual(results.map(res => res.statusCode).sort(), [200, 400]);
        assert.equal(await db.collection('users').countDocuments({ email: alice }), 1);
        await assert.rejects(db.collection('users').insertOne({ email: alice }), { code: 11000 });
        const user = await h.request('user', 'get', '/user');
        assert.equal(user.body.userData.email, alice);
        assert.equal(user.body.userData.passwdHash, undefined);
        assert.equal(user.body.userData._id, undefined);
    });
});
