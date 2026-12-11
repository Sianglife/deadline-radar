const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { MongoClient, ObjectId } = require('mongodb');
const { initializeDatabase } = require('../lib/initialize-database');
const { createReminderHistory } = require('../lib/reminder-history');

require('dotenv').config({ quiet: true });

test('reminder batch and lease integration', { skip: !process.env.TEST_MONGO_URI, timeout: 120000 }, async t => {
    const client = new MongoClient(process.env.TEST_MONGO_URI, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000 });
    const databaseName = `deadline_radar_test_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    let db;
    t.after(async () => {
        try {
            if (db) {
                assert.match(databaseName, /^deadline_radar_test_[a-f0-9]{16}$/);
                for (const collection of await db.listCollections({}, { nameOnly: true }).toArray()) {
                    await db.collection(collection.name).drop();
                }
            }
        } finally { await client.close(); }
    });
    await client.connect();
    db = client.db(databaseName);
    await initializeDatabase(client, databaseName);
    const history = db.collection('notify-history');
    const store = () => createReminderHistory({ client, databaseName });
    const now = new Date('2026-12-17T00:30:00Z');
    const after = ms => new Date(now.getTime() + ms);
    const renderEmail = snapshot => ({ subject: '任務提醒', text: JSON.stringify(snapshot) });
    const start = (api = store(), date = now, renderer = renderEmail) => api.createScheduledBatch({
        now: date, from: 'Deadline Radar <test@example.com>', renderEmail: renderer,
    });
    let alice, bob, aliceCourse;

    async function scenario(name, callback) {
        await t.test(name, async () => {
            for (const collection of ['users', 'courses', 'tasks', 'notify-history']) {
                await db.collection(collection).deleteMany({});
            }
            alice = { _id: new ObjectId(), email: 'alice@example.com', name: 'Alice', preference: 3, passwdHash: 'DO_NOT_COPY' };
            bob = { _id: new ObjectId(), email: 'bob@example.com', name: 'Bob', preference: 3 };
            aliceCourse = { _id: new ObjectId(), owner: alice.email, name: '數學' };
            const bobCourse = { _id: new ObjectId(), owner: bob.email, name: '英文' };
            await db.collection('users').insertMany([alice, bob, { email: 'empty@example.com', name: 'Empty', preference: 0 }]);
            await db.collection('courses').insertMany([aliceCourse, bobCourse]);
            await db.collection('tasks').insertMany([
                { owner: alice.email, course_id: aliceCourse._id, title: '作業', description: '第一章', type: 'homework', endTime: new Date('2026-12-20T15:59:00Z') },
                { owner: alice.email, course_id: aliceCourse._id, title: '考試', type: 'test', endTime: new Date('2026-12-19T15:59:00Z'), notified: false },
                { owner: bob.email, course_id: bobCourse._id, title: '英文作業', type: 'homework', endTime: new Date('2026-12-20T15:59:00Z') },
            ]);
            await callback();
        });
    }

    await scenario('one transaction stores complete per-user snapshots and excludes password hashes', async () => {
        const result = await start();
        assert.equal(result.status, 'created');
        assert.equal(result.batch.recipientCount, 2);
        assert.equal(result.batch.taskCount, 3);
        const retry = await store().getBatchForRetry(now);
        assert.equal(retry.recipients.length, 2);
        const a = retry.recipients.find(row => row.userId.equals(alice._id));
        assert.equal(a.payload.to, alice.email);
        assert.equal(a.snapshot.user.preference, 3);
        assert.deepEqual(a.snapshot.courses, [{ _id: aliceCourse._id, name: '數學' }]);
        assert.equal(a.snapshot.tasks.length, 2);
        assert.equal(a.taskIds.length, 2);
        assert.equal(a.status, 'pending');
        assert.equal(a.attemptCount, 0);
        assert.doesNotMatch(JSON.stringify(retry), /passwdHash|DO_NOT_COPY/);
        assert.equal(new Set(retry.recipients.map(row => row.idempotencyKey)).size, 2);
        assert.equal(await db.collection('tasks').countDocuments({ notified: true }), 0);
    });

    await scenario('concurrent initial calls produce one batch and record every loser as ignored', async () => {
        const results = await Promise.all(Array.from({ length: 4 }, () => start()));
        assert.equal(results.filter(row => row.status === 'created').length, 1);
        assert.equal(await history.countDocuments({ kind: 'batch' }), 1);
        assert.equal(await history.countDocuments({ kind: 'recipient' }), 2);
        assert.equal(await history.countDocuments({ kind: 'ignored' }), 3);
        assert.equal((await start(store())).status, 'ignored');
        assert.equal((await history.findOne({ kind: 'control' })).lastBatchStartedAt.getTime(), now.getTime());
    });

    await scenario('23 hours is strict; ignored calls create no snapshot and never advance the timer', async () => {
        await start();
        for (const interval of [23 * 3600000 - 1, 23 * 3600000]) {
            const result = await start(store(), after(interval));
            assert.equal(result.reason, 'within_global_interval');
        }
        assert.equal(await history.countDocuments({ kind: 'batch' }), 1);
        assert.equal(await history.countDocuments({ kind: 'ignored' }), 2);
        assert.equal((await history.findOne({ kind: 'control' })).lastBatchStartedAt.getTime(), now.getTime());
        assert.equal((await start(store(), after(23 * 3600000 + 1))).status, 'created');
        assert.equal(await history.countDocuments({ kind: 'batch' }), 2);
    });

    await scenario('same calendar day still prevents a second batch after more than 23 hours', async () => {
        await start(store(), new Date('2026-12-17T00:00:00+08:00'));
        const result = await start(store(), new Date('2026-12-17T23:30:00+08:00'));
        assert.equal(result.reason, 'same_day_batch_exists');
        assert.equal(await history.countDocuments({ kind: 'batch' }), 1);
    });

    await scenario('concurrent calls across midnight cannot bypass the global singleton', async () => {
        const results = await Promise.all([
            start(store(), new Date('2026-12-17T23:59:00+08:00')),
            start(store(), new Date('2026-12-18T00:01:00+08:00')),
        ]);
        assert.equal(results.filter(row => row.status === 'created').length, 1);
        assert.equal(await history.countDocuments({ kind: 'batch' }), 1);
        assert.equal(await history.countDocuments({ kind: 'ignored' }), 1);
    });

    await scenario('snapshot failure rolls back partial recipients, batch and global start time', async () => {
        let calls = 0;
        await assert.rejects(start(store(), now, snapshot => {
            if (++calls === 2) throw new Error('render failure');
            return renderEmail(snapshot);
        }), /render failure/);
        assert.equal(await history.countDocuments({ kind: { $in: ['batch', 'recipient'] } }), 0);
        const control = await history.findOne({ kind: 'control' });
        assert.equal(Object.hasOwn(control, 'lastBatchStartedAt'), false);
        assert.equal((await start()).status, 'created');
    });

    await scenario('manual retry reads immutable data after source edits and never adds recipients', async () => {
        await start();
        const original = await store().getBatchForRetry(now);
        await db.collection('users').updateOne({ _id: alice._id }, { $set: { name: 'Changed', preference: 0 } });
        await db.collection('tasks').updateMany({ owner: alice.email }, { $set: { title: 'Changed' } });
        await db.collection('courses').updateOne({ _id: aliceCourse._id }, { $set: { name: 'Changed' } });
        await db.collection('users').insertOne({ email: 'new@example.com', preference: 3 });
        assert.deepEqual(await store().getBatchForRetry(after(3600000)), original);
        assert.equal(await store().getBatchForRetry(after(24 * 3600000)), null);
        assert.equal((await history.findOne({ kind: 'control' })).lastBatchStartedAt.getTime(), now.getTime());
    });

    await scenario('manual retry with no batch does not initialize control or create a snapshot', async () => {
        assert.equal(await store().getBatchForRetry(now), null);
        assert.equal(await history.countDocuments({}), 0);
    });

    await scenario('user, task and course reads share one snapshot despite concurrent source updates', async () => {
        let changed = false;
        const interceptedClient = {
            withSession: callback => client.withSession(callback),
            db: () => ({ collection(name) {
                const collection = db.collection(name);
                if (name !== 'users') return collection;
                return { find(...args) {
                    const cursor = collection.find(...args);
                    const read = cursor.toArray.bind(cursor);
                    cursor.toArray = async () => {
                        const users = await read();
                        if (!changed) {
                            changed = true;
                            await db.collection('courses').updateOne({ _id: aliceCourse._id }, { $set: { name: 'Concurrent edit' } });
                            await db.collection('tasks').updateMany({ owner: alice.email }, { $set: { title: 'Concurrent edit' } });
                        }
                        return users;
                    };
                    return cursor;
                } };
            } }),
        };
        await start(createReminderHistory({ client: interceptedClient, databaseName }));
        const a = await history.findOne({ kind: 'recipient', userId: alice._id });
        assert.equal(a.snapshot.courses[0].name, '數學');
        assert.equal(a.snapshot.tasks.some(task => task.title === 'Concurrent edit'), false);
        assert.equal((await db.collection('courses').findOne({ _id: aliceCourse._id })).name, 'Concurrent edit');
    });

    await scenario('no eligible tasks stores a completed empty daily batch', async () => {
        await db.collection('tasks').deleteMany({});
        const result = await start();
        assert.equal(result.batch.status, 'completed');
        assert.equal(result.batch.recipientCount, 0);
        assert.equal(await history.countDocuments({ kind: 'recipient' }), 0);
    });

    await scenario('one worker wins a claim; expiry takeover keeps payload/key and fences the old worker', async () => {
        await start();
        const api = store(), { recipients } = await api.getBatchForRetry(now);
        const recipientId = recipients[0]._id;
        const args = { recipientId, now, leaseMs: 60000 };
        const claims = await Promise.all(Array.from({ length: 5 }, () => store().claimRecipient(args)));
        const first = claims.find(Boolean);
        assert.equal(claims.filter(Boolean).length, 1);
        assert.equal(first.attemptCount, 1);
        assert.equal(await api.claimRecipient({ ...args, now: after(59999) }), null);
        assert.equal(await api.recordSuccess({ recipientId, now: after(60000), claimToken: first.claimToken, resendEmailId: 'expired' }), null);
        const second = await store().claimRecipient({ ...args, now: after(60000) });
        assert.notEqual(second.claimToken, first.claimToken);
        assert.equal(second.attemptCount, 2);
        assert.equal(second.idempotencyKey, first.idempotencyKey);
        assert.deepEqual(second.payload, first.payload);
        const stale = { recipientId, claimToken: first.claimToken, now: after(60001) };
        assert.equal(await api.renewClaim({ ...stale, leaseMs: 60000 }), null);
        assert.equal(await api.recordFailure({ ...stale, status: 'failed', reason: 'interrupted' }), null);
        assert.equal(await api.recordSuccess({ ...stale, resendEmailId: 'stale' }), null);
        const renewed = await api.renewClaim({ recipientId, claimToken: second.claimToken, now: after(61000), leaseMs: 60000 });
        assert.equal(renewed.leaseExpiresAt.getTime(), after(121000).getTime());
        assert.equal(await db.collection('tasks').countDocuments({ notified: true }), 0);
    });

    await scenario('failures are retryable immediately; success marks only the frozen task IDs atomically', async () => {
        await start();
        const api = store(), { recipients } = await api.getBatchForRetry(now);
        const recipientId = recipients.find(row => row.userId.equals(alice._id))._id;
        let claimed = await api.claimRecipient({ recipientId, now, leaseMs: 60000 });
        const failed = await api.recordFailure({ recipientId, now: after(1), claimToken: claimed.claimToken, status: 'failed', reason: 'provider_rejected' });
        assert.equal(failed.status, 'failed');
        assert.equal(failed.sentAt, undefined);
        claimed = await api.claimRecipient({ recipientId, now: after(2), leaseMs: 60000 });
        await db.collection('tasks').insertOne({ owner: alice.email, title: 'new task', notified: false });
        const success = await api.recordSuccess({ recipientId, now: after(3), claimToken: claimed.claimToken, resendEmailId: 'test-email-id' });
        assert.equal(success.status, 'succeeded');
        assert.equal(success.resendEmailId, 'test-email-id');
        assert.equal(await db.collection('tasks').countDocuments({ notified: true }), 2);
        assert.equal((await db.collection('tasks').findOne({ title: 'new task' })).notified, false);
        assert.equal(await api.claimRecipient({ recipientId, now: after(4), leaseMs: 60000 }), null);
        assert.equal((await history.findOne({ kind: 'control' })).lastBatchStartedAt.getTime(), now.getTime());
    });

    await scenario('unknown outcomes leave tasks unmarked and do not block the next day', async () => {
        await start();
        const api = store(), { recipients } = await api.getBatchForRetry(now);
        const recipientId = recipients[0]._id;
        const claim = await api.claimRecipient({ recipientId, now, leaseMs: 60000 });
        await api.recordFailure({ recipientId, now: after(1), claimToken: claim.claimToken, status: 'unknown', reason: 'request_timeout' });
        assert.equal(await db.collection('tasks').countDocuments({ notified: true }), 0);
        assert.equal((await start(store(), after(24 * 3600000))).batch.recipientCount, 2);
    });

    await scenario('success rollback leaves the claim and all tasks unchanged', async () => {
        await start();
        const api = store(), { recipients } = await api.getBatchForRetry(now);
        const recipientId = recipients[0]._id;
        const claim = await api.claimRecipient({ recipientId, now, leaseMs: 60000 });
        const failingClient = {
            withSession: callback => client.withSession(callback),
            db: () => ({ collection(name) {
                return name === 'tasks' ? { updateMany() { throw new Error('task update failed'); } } : db.collection(name);
            } }),
        };
        const args = { recipientId, now: after(1), claimToken: claim.claimToken, resendEmailId: 'test-email-id' };
        await assert.rejects(createReminderHistory({ client: failingClient, databaseName }).recordSuccess(args), /task update failed/);
        const record = await history.findOne({ _id: recipientId });
        assert.equal(record.status, 'sending');
        assert.equal(record.sentAt, undefined);
        assert.equal(await db.collection('tasks').countDocuments({ notified: true }), 0);
        assert.equal((await api.recordSuccess(args)).status, 'succeeded');
    });

    await scenario('leases stop at Taipei midnight and cannot authorize another day', async () => {
        await start();
        const api = store(), { recipients } = await api.getBatchForRetry(now);
        const recipientId = recipients[0]._id, late = new Date('2026-12-17T23:59:59+08:00');
        const claim = await api.claimRecipient({ recipientId, now: late, leaseMs: 60000 });
        assert.equal(claim.leaseExpiresAt.toISOString(), '2026-12-17T16:00:00.000Z');
        const midnight = new Date(claim.leaseExpiresAt);
        assert.equal(await api.claimRecipient({ recipientId, now: midnight, leaseMs: 60000 }), null);
        assert.equal(await api.recordSuccess({ recipientId, now: midnight, claimToken: claim.claimToken, resendEmailId: 'late' }), null);
        await assert.rejects(api.claimRecipient({ recipientId, now, leaseMs: 0 }), TypeError);
        await assert.rejects(api.recordFailure({ recipientId, now, claimToken: claim.claimToken, status: 'failed', reason: 'raw secrets' }), TypeError);
    });
});
