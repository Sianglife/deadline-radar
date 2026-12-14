const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { MongoClient } = require('mongodb');
const { alice, bob, fixture, barrier, httpClient, ObjectId, loggedIn } = require('../test-support/fixture');
const { ensureTronclassIndexes } = require('../lib/tronclass-import');
const loadSessionStore = require('../test-support/session-store');
const { sign } = createRequire(require.resolve('express-session'))('cookie-signature');

test('MongoDB replica-set integration', { skip: !process.env.TEST_MONGO_URI, timeout: 60000 }, async t => {
    // Deliberately do not load .env or use the application's MONGO_URI/database.
    const client = new MongoClient(process.env.TEST_MONGO_URI, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000 });
    // Keep the full UUID while fitting Atlas free clusters' 38-byte limit.
    const name = `drt_${randomUUID().replaceAll('-', '')}`;
    let db;
    t.after(async () => {
        try {
            if (db) {
                assert.match(name, /^drt_[a-f0-9]{32}$/);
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
    await ensureTronclassIndexes(db);
    const connection = { client, mongo_db_name: name };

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

    const importOwner = 'import-owner@example.com';
    const importItem = changes => ({ id: 10001, course_id: 20001, course_name: 'Import course', title: 'Homework', end_time: '2026-12-15T15:59:00Z', type: 'homework', ...changes });
    const sendImport = (h, items, owner = importOwner) => h.request('import', 'post', '/tronclass', { items }, loggedIn(owner), { Origin: 'http://localhost:3000' });

    await t.test('real concurrent imports converge on one course and task and preserve local descriptions', async () => {
        const h = fixture(undefined, {}, connection);
        const results = await Promise.all(Array.from({ length: 8 }, () => sendImport(h, [importItem()])));
        assert.ok(results.every(res => res.statusCode === 200), JSON.stringify(results.map(res => res.body)));
        assert.equal(results.reduce((sum, res) => sum + res.body.coursesCreated, 0), 1);
        assert.equal(results.reduce((sum, res) => sum + res.body.tasksCreated, 0), 1);
        assert.equal(results.reduce((sum, res) => sum + res.body.tasksUnchanged, 0), 7);
        assert.equal(await db.collection('courses').countDocuments({ owner: importOwner }), 1);
        assert.equal(await db.collection('tasks').countDocuments({ owner: importOwner }), 1);
        const task = await db.collection('tasks').findOne({ owner: importOwner });
        await db.collection('tasks').updateOne({ _id: task._id }, { $set: { description: 'keep notes', notified: true } });
        const updated = await sendImport(h, [importItem({ title: 'Updated', end_time: '2026-12-16T23:59:00+08:00' })]);
        assert.equal(updated.body.tasksUpdated, 1);
        const after = await db.collection('tasks').findOne({ _id: task._id });
        assert.equal(after.description, 'keep notes');
        assert.equal(after.notified, false);
        assert.equal(after.endTime.toISOString(), '2026-12-16T15:59:00.000Z');
        assert.equal(after.externalId, '10001');
        assert.ok(after.course_id instanceof ObjectId);
        assert.ok(after.syncedAt instanceof Date);
        const foreign = await sendImport(h, [importItem()], 'other-import@example.com');
        assert.equal(foreign.body.tasksCreated, 1);
        assert.equal((await db.collection('tasks').findOne({ owner: importOwner })).title, 'Updated');
        assert.deepEqual(h.logs, []);
    });

    await t.test('real partial indexes reject duplicate source keys but allow unrelated manual data', async () => {
        const owner = 'partial-index@example.com';
        const course = { owner, name: 'Manual' };
        await db.collection('courses').insertMany([{ ...course }, { ...course }]);
        await db.collection('tasks').insertMany([{ owner }, { owner }]);
        const h = fixture(undefined, {}, connection);
        assert.equal((await sendImport(h, [importItem()], owner)).statusCode, 200);
        const importedCourse = await db.collection('courses').findOne({ owner, source: 'tronclass' });
        const importedTask = await db.collection('tasks').findOne({ owner, source: 'tronclass' });
        const { _id: courseId, ...duplicateCourse } = importedCourse;
        const { _id: taskId, ...duplicateTask } = importedTask;
        await assert.rejects(db.collection('courses').insertOne(duplicateCourse), { code: 11000 });
        await assert.rejects(db.collection('tasks').insertOne(duplicateTask), { code: 11000 });
        assert.ok(importedTask.course_id.equals(courseId));
    });

    await t.test('real failed-item rollback leaves prior imports committed and safely retryable', async () => {
        const owner = 'partial-import@example.com';
        const error = new Error('simulated import write failure');
        let writes = 0;
        const h = fixture(undefined, {}, interceptedConnection((collection, method, execute) => {
            if (collection === 'tasks' && method === 'updateOne' && ++writes === 2) throw error;
            return execute();
        }));
        const batch = [importItem(), importItem({ id: 10002, course_id: 20002 })];
        const failed = await sendImport(h, batch, owner);
        assert.equal(failed.statusCode, 500);
        assert.equal(failed.body.partialImportPossible, true);
        assert.equal(await db.collection('courses').countDocuments({ owner }), 1);
        assert.equal(await db.collection('tasks').countDocuments({ owner }), 1);
        const retried = await sendImport(h, batch, owner);
        assert.equal(retried.statusCode, 200);
        assert.equal(retried.body.tasksCreated, 1);
        assert.equal(retried.body.tasksUnchanged, 1);
        assert.equal(await db.collection('tasks').countDocuments({ owner }), 2);
        assert.deepEqual(h.logs, [[error]]);
    });

    for (const deletionFirst of [false, true]) {
        await t.test(`real import/course deletion race: deletion ${deletionFirst ? 'starts first and import recreates the course' : 'includes the in-progress import'}`, { timeout: 15000 }, async t => {
            const owner = `import-race-${deletionFirst}@example.com`;
            await sendImport(fixture(undefined, {}, connection), [importItem()], owner);
            const course = await db.collection('courses').findOne({ owner });
            const gate = barrier();
            t.after(gate.release);
            let signal;
            const attempted = new Promise(resolve => { signal = resolve; });
            const writer = fixture(undefined, {}, interceptedConnection(async (collection, method, execute) => {
                if (deletionFirst && collection === 'courses' && method === 'updateOne') signal();
                if (!deletionFirst && collection === 'tasks' && method === 'updateOne') await gate.wait();
                return execute();
            }));
            const deleter = fixture(undefined, {}, interceptedConnection(async (collection, method, execute) => {
                if (!deletionFirst && collection === 'courses' && method === 'deleteOne') signal();
                const result = await execute();
                if (deletionFirst && collection === 'tasks' && method === 'deleteMany') await gate.wait();
                return result;
            }));
            const remove = () => deleter.request('course', 'delete', '/', { course_id: String(course._id) }, loggedIn(owner));
            const write = () => sendImport(writer, [importItem({ title: 'During deletion' })], owner);
            const first = deletionFirst ? remove() : write();
            await gate.entered;
            const second = deletionFirst ? write() : remove();
            await attempted;
            gate.release();
            const results = await Promise.all([first, second]);
            assert.ok(results.every(res => res.statusCode === 200));
            assert.equal(await db.collection('courses').countDocuments({ _id: course._id }), 0);
            assert.equal(await db.collection('tasks').countDocuments({ course_id: course._id }), 0);
            if (deletionFirst) {
                const recreated = await db.collection('courses').findOne({ owner });
                const task = await db.collection('tasks').findOne({ owner });
                assert.ok(task.course_id.equals(recreated._id));
            } else {
                assert.equal(await db.collection('tasks').countDocuments({ owner }), 0);
            }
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
