const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { MongoClient } = require('mongodb');
const { alice, bob, fixture, barrier, httpClient, ObjectId } = require('../test-support/fixture');
const loadSessionStore = require('../test-support/session-store');
const { sign } = createRequire(require.resolve('express-session'))('cookie-signature');
const { initializeDatabase } = require('../lib/initialize-database');
const { findReminderTasks } = require('../lib/reminder-tasks');

// Explicit environment variables take precedence over .env; never use MONGO_URI.
require('dotenv').config({ quiet: true });

test('MongoDB replica-set integration', { skip: !process.env.TEST_MONGO_URI, timeout: 60000 }, async t => {
    // Always use an isolated random database, regardless of MONGO_DB_NAME in .env.
    const client = new MongoClient(process.env.TEST_MONGO_URI, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000 });
    // 36 bytes total: also fits Atlas environments with a 38-byte name limit.
    const name = `deadline_radar_test_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    let db;
    t.after(async () => {
        try {
            if (db) {
                assert.match(name, /^deadline_radar_test_[a-f0-9]{16}$/);
                // readWrite test accounts may drop collections without dropDatabase.
                const collections = await db.listCollections({}, { nameOnly: true }).toArray();
                for (const collection of collections) {
                    await db.collection(collection.name).drop();
                }
            }
        } finally {
            await client.close();
        }
    });
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    assert.ok(hello.setName || hello.msg === 'isdbgrid', 'TEST_MONGO_URI must point to a replica set or sharded cluster');
    db = client.db(name);
    await initializeDatabase(client, name);
    const connection = { client, mongo_db_name: name };

    await t.test('reminder query selects only eligible owned tasks with strict deadlines and legacy notified compatibility', async () => {
        const owner = 'reminder-query@example.com';
        const now = new Date('2026-12-17T00:30:00Z');
        const task = (title, endTime, extra = {}) => ({ owner, type: 'homework', title, endTime: new Date(endTime), ...extra });
        await db.collection('tasks').insertMany([
            task('expired', '2026-12-17T00:29:59.999Z'),
            task('at-now', now),
            task('legacy-today', '2026-12-17T00:30:00.001Z'),
            task('null-today', '2026-12-17T15:59:59.999Z', { notified: null }),
            task('future-test', '2026-12-18T00:00:00Z', { type: 'test', notified: false }),
            task('false-last-day', '2026-12-20T15:59:59.999Z', { notified: false }),
            task('outside-range', '2026-12-20T16:00:00Z'),
            task('already-notified', '2026-12-17T01:00:00Z', { notified: true }),
            task('foreign', '2026-12-17T01:00:00Z', { owner: 'another-owner@example.com' }),
            task('wrong-type', '2026-12-17T01:00:00Z', { type: 'other' }),
            task('invalid-date-type', '2026-12-17T01:00:00Z', { endTime: '2026-12-17T01:00:00Z' }),
        ]);
        const titles = tasks => tasks.map(task => task.title).sort();
        assert.deepEqual(titles(await findReminderTasks(db, { email: owner, preference: 3 }, now)),
            ['false-last-day', 'future-test', 'legacy-today', 'null-today']);
        await client.withSession(session => session.withTransaction(async () => {
            assert.deepEqual(titles(await findReminderTasks(db, { email: owner, preference: 0 }, now, { session })),
                ['legacy-today', 'null-today']);
        }));
        const legacy = await db.collection('tasks').findOne({ owner, title: 'legacy-today' });
        assert.equal(Object.hasOwn(legacy, 'notified'), false);
        assert.equal(await db.collection('tasks').countDocuments({ owner, notified: true }), 1);
    });

    await t.test('notify-history initialization is repeatable and enforces uniqueness only for the intended kind', async () => {
        await initializeDatabase(client, name);
        const history = db.collection('notify-history');
        const batchDate = '2026-12-10', userId = new ObjectId(), batchId = new ObjectId();
        await history.insertOne({ _id: batchId, kind: 'batch', batchDate });
        await assert.rejects(history.insertOne({ kind: 'batch', batchDate }), { code: 11000 });
        await history.insertOne({ kind: 'batch', batchDate: '2026-12-11' });
        await history.insertOne({ kind: 'recipient', batchDate, userId, batchId, status: 'pending' });
        await assert.rejects(history.insertOne({ kind: 'recipient', batchDate, userId, batchId: new ObjectId() }), { code: 11000 });
        await history.insertOne({ kind: 'recipient', batchDate, userId: new ObjectId(), batchId });
        await history.insertOne({ kind: 'recipient', batchDate: '2026-12-11', userId });
        await history.insertMany([
            { kind: 'ignored', batchDate }, { kind: 'ignored', batchDate },
            { _id: 'deadline-reminder-control', kind: 'control' },
        ]);
        await assert.rejects(history.insertOne({ _id: 'deadline-reminder-control', kind: 'control' }), { code: 11000 });
        const pending = await history.find({ kind: 'recipient', batchId, status: 'pending' }).hint('notify_batch_status').toArray();
        assert.equal(pending.length, 1);
        const indexes = await history.indexes();
        assert.equal(indexes.length, 4);
        assert.equal(indexes.some(index => 'expireAfterSeconds' in index), false);
    });

    await t.test('connect-mongo preserves legacy sessions and persists HTTP login/logout with a TTL index', async t => {
        let closes = 0;
        class SessionClient {
            constructor(uri) {
                this.native = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000 });
            }
            connect() { return this.native.connect(); }
            db(databaseName) {
                // Keep the production database name assertion without touching it.
                assert.equal(databaseName, 'session');
                return this.native.db(name);
            }
            close() { closes++; return this.native.close(); }
        }
        const managed = loadSessionStore(SessionClient, process.env.TEST_MONGO_URI);
        t.after(async () => {
            await managed.close();
            assert.equal(closes, 1);
        });
        await managed.waitUntilReady();
        const sessions = db.collection('sessions');
        const ttl = (await sessions.indexes()).find(index => index.key.expires === 1);
        assert.ok(ttl);
        assert.equal(ttl.expireAfterSeconds, 0);

        const email = 'session-owner@example.com';
        const password = 'session-integration-password';
        await db.collection('users').insertOne({ email, passwdHash: await bcrypt.hash(password, 4) });
        const id = randomUUID(), expires = new Date(Date.now() + 86400000);
        // This is the document shape previously written by connect-mongodb-session.
        await sessions.insertOne({ _id: id, expires, session: {
            isLogin: true, userId: email,
            cookie: { originalMaxAge: 86400000, expires, path: '/', httpOnly: true, sameSite: 'lax' },
        } });
        const oldCookie = `session=${encodeURIComponent(`s:${sign(id, 'isolated-test-secret')}`)}`;
        const h = fixture(undefined, {}, connection);
        const browser = await httpClient(t, h.app({ sessionStore: managed.store }));
        const legacyUser = await browser.request('/user', { headers: { Cookie: oldCookie } });
        assert.equal(legacyUser.status, 200);
        assert.equal(legacyUser.body.userData.email, email);
        const headers = { Origin: 'http://localhost:3000' };
        assert.equal((await browser.request('/logout/', {
            method: 'POST', headers: { ...headers, Cookie: oldCookie },
        })).status, 200);
        assert.equal(await sessions.countDocuments({ _id: id }), 0);
        assert.equal((await browser.request('/user', { headers: { Cookie: oldCookie } })).status, 403);

        const login = await browser.request('/login/', { method: 'POST', headers, body: { email, password } });
        assert.equal(login.status, 200);
        assert.ok(login.headers.get('set-cookie'));
        const persisted = await sessions.findOne({ 'session.userId': email });
        assert.ok(persisted);
        assert.equal(typeof persisted.session, 'object');
        assert.equal(persisted.session.isLogin, true);
        assert.ok(persisted.expires instanceof Date);
        assert.ok(persisted.expires > new Date());
        assert.equal((await browser.request('/user')).body.userData.email, email);
        const loginCookie = browser.cookie();
        assert.equal((await browser.request('/logout/', { method: 'POST', headers })).status, 200);
        assert.equal(await sessions.countDocuments({ _id: persisted._id }), 0);
        assert.equal((await browser.request('/user', { headers: { Cookie: loginCookie } })).status, 403);
        assert.deepEqual(h.logs, []);
    });

    function interceptedConnection(intercept) {
        return { mongo_db_name: name, client: {
            withSession: callback => client.withSession(callback),
            db: dbName => ({ collection(collectionName) {
                const collection = client.db(dbName).collection(collectionName);
                return new Proxy(collection, { get(target, property) {
                    const value = Reflect.get(target, property, target);
                    return typeof value === 'function'
                        ? (...args) => intercept(collectionName, property, () => value.apply(target, args))
                        : value;
                } });
            } }),
        } };
    }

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

    for (const mode of ['add', 'move']) {
        async function seedTaskWrite() {
            const source = new ObjectId(), target = new ObjectId(), task = new ObjectId();
            await db.collection('courses').insertMany([{ _id: source, owner: alice }, { _id: target, owner: alice }]);
            await db.collection('tasks').insertOne({ _id: task, owner: alice, course_id: source });
            const body = mode === 'add'
                ? { course_id: String(target), title: 'Concurrent task', type: 'homework', endTime: '2026-12-31T12:00:00Z' }
                : { task_id: String(task), course_id: String(target) };
            return { source, target, task, body };
        }
        const operation = mode === 'add' ? 'insertOne' : 'updateOne';
        const write = (h, body) => h.request('task', mode === 'add' ? 'post' : 'patch', mode === 'add' ? '/add' : '/', body);

        await t.test(`real concurrent ${mode}: a task write already in progress is included in course deletion`, { timeout: 15000 }, async t => {
            const { target, body } = await seedTaskWrite();
            const gate = barrier();
            t.after(gate.release);
            let signalDeletion;
            const deletionStarted = new Promise(resolve => { signalDeletion = resolve; });
            const writer = fixture(undefined, {}, interceptedConnection(async (collection, method, execute) => {
                if (collection === 'tasks' && method === operation) await gate.wait();
                return execute();
            }));
            const deleter = fixture(undefined, {}, interceptedConnection((collection, method, execute) => {
                if (collection === 'courses' && method === 'deleteOne') signalDeletion();
                return execute();
            }));
            const writing = write(writer, body);
            await gate.entered;
            const deleting = deleter.request('course', 'delete', '/', { course_id: String(target) });
            try { await deletionStarted; }
            finally { gate.release(); }
            const [written, deleted] = await Promise.all([writing, deleting]);
            assert.equal(written.statusCode, 200);
            assert.equal(deleted.statusCode, 200);
            assert.equal(await db.collection('courses').countDocuments({ _id: target }), 0);
            assert.equal(await db.collection('tasks').countDocuments({ course_id: target }), 0);
            assert.deepEqual(writer.logs, []);
            assert.deepEqual(deleter.logs, []);
        });

        await t.test(`real concurrent ${mode}: course deletion that wins rejects the task write`, { timeout: 15000 }, async t => {
            const { source, target, task, body } = await seedTaskWrite();
            const deletingGate = barrier(), writingGate = barrier();
            t.after(() => { deletingGate.release(); writingGate.release(); });
            let signalCourse;
            const courseAttempted = new Promise(resolve => { signalCourse = resolve; });
            const deleter = fixture(undefined, {}, interceptedConnection(async (collection, method, execute) => {
                const result = await execute();
                if (collection === 'tasks' && method === 'deleteMany') await deletingGate.wait();
                return result;
            }));
            const writer = fixture(undefined, {}, interceptedConnection(async (collection, method, execute) => {
                if (collection === 'courses' && method === 'findOne') {
                    // Reproduce the old stale-read window before deletion commits.
                    const result = await execute();
                    signalCourse();
                    return result;
                }
                if (collection === 'courses' && method === 'updateOne') signalCourse();
                if (collection === 'tasks' && method === operation) await writingGate.wait();
                return execute();
            }));
            const deleting = deleter.request('course', 'delete', '/', { course_id: String(target) });
            await deletingGate.entered;
            const writing = write(writer, body);
            try { await courseAttempted; }
            finally { deletingGate.release(); }
            let deleted;
            try { deleted = await deleting; }
            finally { writingGate.release(); }
            const written = await writing;
            assert.equal(deleted.statusCode, 200);
            assert.equal(written.statusCode, 400);
            assert.deepEqual(written.body, { message: 'course_id not found' });
            assert.equal(await db.collection('courses').countDocuments({ _id: target }), 0);
            assert.equal(await db.collection('tasks').countDocuments({ course_id: target }), 0);
            assert.ok((await db.collection('tasks').findOne({ _id: task })).course_id.equals(source));
            assert.deepEqual(writer.logs, []);
            assert.deepEqual(deleter.logs, []);
        });
    }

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
