const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { alice, bob, fixture, loggedIn, httpClient, ObjectId } = require('../test-support/fixture');
const { ensureTronclassIndexes } = require('../lib/tronclass-import');

const headers = { Origin: 'http://localhost:3000' };
const item = changes => ({ id: 10001, course_id: 20001, course_name: 'Course', title: 'Homework', end_time: '2026-12-15T23:59:00+08:00', type: 'homework', ...changes });
const counts = changes => ({ coursesCreated: 0, tasksCreated: 0, tasksUpdated: 0, tasksUnchanged: 0, tasksSkipped: 0, ...changes });
const send = (h, items, owner = alice, requestHeaders = headers) => h.request('import', 'post', '/tronclass', { items }, loggedIn(owner), requestHeaders);

test('import creates owned courses/tasks using only whitelisted fields and UTC BSON dates', async () => {
    const h = fixture();
    const res = await send(h, [item({ course_name: ' Course ', title: ' Homework ', owner: bob, source: 'manual', _id: new ObjectId(), description: 'forged', createAt: 'forged', $set: { owner: bob } }), item({ id: 10002 })]);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, counts({ coursesCreated: 1, tasksCreated: 2 }));
    const course = h.db.rows('courses')[0], task = h.db.rows('tasks')[0];
    assert.equal(h.db.rows('courses').length, 1);
    assert.equal(course.owner, alice);
    assert.equal(course.name, 'Course');
    assert.equal(course.source, 'tronclass');
    assert.equal(course.externalCourseId, '20001');
    assert.equal(task.externalId, '10001');
    assert.ok(task.course_id.equals(course._id));
    assert.equal(task.owner, alice);
    assert.equal(task.title, 'Homework');
    assert.equal(task.description, '');
    assert.equal(task.source, 'tronclass');
    assert.equal(task.endTime.toISOString(), '2026-12-15T15:59:00.000Z');
    assert.ok(task.createAt instanceof Date);
    assert.ok(task.syncedAt instanceof Date);
    assert.equal(task.updateAt, null);
    assert.equal(course.updateAt, null);
});

test('reimport is idempotent, normalizes equivalent timestamps and preserves user descriptions', async () => {
    const h = fixture();
    await send(h, [item()]);
    const task = h.db.rows('tasks')[0], originalCreated = task.createAt;
    task.description = 'my notes';
    task.syncedAt = new Date(0);
    const same = await send(h, [item({ end_time: '2026-12-15T15:59:00Z' })]);
    assert.deepEqual(same.body, counts({ tasksUnchanged: 1 }));
    assert.equal(h.db.rows('tasks')[0].updateAt, null);
    assert.ok(h.db.rows('tasks')[0].syncedAt > new Date(0));
    const updated = await send(h, [item({ title: 'New title', course_name: 'Renamed course', end_time: '2026-12-16T15:59:00Z' })]);
    assert.deepEqual(updated.body, counts({ tasksUpdated: 1 }));
    const after = h.db.rows('tasks')[0];
    assert.equal(after.description, 'my notes');
    assert.equal(after.title, 'New title');
    assert.equal(after.createAt, originalCreated);
    assert.ok(after.updateAt instanceof Date);
    assert.equal(after.endTime.toISOString(), '2026-12-16T15:59:00.000Z');
    assert.equal(h.db.rows('courses')[0].name, 'Renamed course');
    assert.ok(h.db.rows('courses')[0].updateAt instanceof Date);
    const updateAt = after.updateAt;
    await send(h, [item({ title: 'New title', course_name: 'Renamed course', end_time: '2026-12-16T15:59:00Z' })]);
    assert.equal(h.db.rows('tasks')[0].updateAt, updateAt);
    assert.equal(h.db.rows('tasks').length, 1);
});

test('extending an imported deadline resets notified only on that task and preserves descriptions', async () => {
    const h = fixture();
    await send(h, [item(), item({ id: 10002 })]);
    for (const task of h.db.rows('tasks')) task.notified = true;
    h.db.rows('tasks')[0].description = 'keep notes';
    const res = await send(h, [item({ end_time: '2026-12-16T15:59:00Z' })]);
    assert.deepEqual(res.body, counts({ tasksUpdated: 1 }));
    const [extended, untouched] = h.db.rows('tasks');
    assert.equal(extended.notified, false);
    assert.equal(extended.description, 'keep notes');
    assert.equal(extended.endTime.toISOString(), '2026-12-16T15:59:00.000Z');
    assert.equal(untouched.notified, true);
});

test('reimport preserves notified when the deadline is unchanged or earlier, including other content changes', async () => {
    for (const changes of [
        {}, { end_time: '2026-12-15T15:59:00Z' }, { end_time: '2026-12-14T15:59:00Z' },
        { title: 'Renamed homework' }, { course_name: 'Renamed course' },
    ]) {
        const h = fixture();
        await send(h, [item()]);
        h.db.rows('tasks')[0].notified = true;
        const res = await send(h, [item(changes)]);
        assert.equal(res.statusCode, 200);
        assert.equal(h.db.rows('tasks')[0].notified, true, JSON.stringify(changes));
    }
});

test('extending a legacy imported task without notified initializes it to false', async () => {
    const h = fixture();
    await send(h, [item()]);
    assert.equal(Object.hasOwn(h.db.rows('tasks')[0], 'notified'), false);
    assert.equal((await send(h, [item({ end_time: '2026-12-16T15:59:00Z' })])).statusCode, 200);
    assert.equal(h.db.rows('tasks')[0].notified, false);
});

test('a failed deadline extension rolls back notified together with the deadline and can be retried', async () => {
    const h = fixture();
    await send(h, [item()]);
    h.db.rows('tasks')[0].notified = true;
    const originalDeadline = h.db.rows('tasks')[0].endTime.toISOString();
    h.db.failNext('transaction', 'commit');
    const extended = item({ end_time: '2026-12-16T15:59:00Z' });
    assert.equal((await send(h, [extended])).statusCode, 500);
    assert.equal(h.db.rows('tasks')[0].notified, true);
    assert.equal(h.db.rows('tasks')[0].endTime.toISOString(), originalDeadline);
    assert.equal((await send(h, [extended])).statusCode, 200);
    assert.equal(h.db.rows('tasks')[0].notified, false);
});

test('unsupported types and identical batch duplicates are counted as skipped without unnecessary writes', async () => {
    const h = fixture();
    assert.deepEqual((await send(h, [])).body, counts());
    assert.deepEqual((await send(h, [{ type: 'questionnaire' }, { type: 'future-type' }])).body, counts({ tasksSkipped: 2 }));
    assert.equal(h.db.stats.calls, 0);
    const res = await send(h, [item(), item({ title: ' Homework ', end_time: '2026-12-15T15:59:00Z' }), { type: 'questionnaire' }]);
    assert.deepEqual(res.body, counts({ coursesCreated: 1, tasksCreated: 1, tasksSkipped: 2 }));
});

test('validation rejects the entire batch before opening a database session', async () => {
    const invalidItems = [
        [null, 'item'], [[], 'item'], [{}, 'type'], [item({ type: null }), 'type'],
        ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '10001', { $ne: null }].map(id => [item({ id }), 'id']),
        [item({ course_id: 0 }), 'course_id'], [item({ course_id: '20001' }), 'course_id'],
        [item({ title: '' }), 'title'], [item({ title: ' '.repeat(5) }), 'title'],
        [item({ title: 'a'.repeat(301) }), 'title'], [item({ course_name: 'a'.repeat(201) }), 'course_name'],
        [item({ course_name: {} }), 'course_name'],
        ...['', null, '2026-02-30T00:00:00Z', '2026-12-15', '2026-12-15T23:59:00', '2026-12-15T24:00:00Z', '2026-12-15T23:59:00.1234Z'].map(end_time => [item({ end_time }), 'end_time']),
    ];
    for (const [invalid, field] of invalidItems) {
        const h = fixture();
        const res = await send(h, [item(), invalid]);
        assert.equal(res.statusCode, 400, JSON.stringify(invalid));
        assert.equal(res.body.error, 'INVALID_ITEM');
        assert.equal(res.body.itemIndex, 1);
        assert.equal(res.body.field, field);
        assert.equal(h.db.stats.calls, 0);
        assert.equal(h.db.stats.sessions, 0);
    }
    const h = fixture();
    for (const body of [undefined, null, [], {}, { items: {} }]) {
        const res = await h.request('import', 'post', '/tronclass', body, loggedIn(alice), headers);
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.field, 'items');
    }
    assert.equal(h.db.stats.calls, 0);
});

test('batch conflicts include contradictory task data and course names across different tasks', async () => {
    for (const changed of [{ title: 'Other' }, { end_time: '2026-12-16T15:59:00Z' }, { id: 10002, course_name: 'Other course name' }]) {
        const h = fixture();
        const res = await send(h, [item(), item(changed)]);
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, 'BATCH_CONFLICT');
        assert.equal(res.body.itemIndex, 1);
        assert.equal(h.db.stats.calls, 0);
    }
});

test('the accepted limits include 200 items and Unicode names; excess item counts return 413', async () => {
    const h = fixture();
    const res = await send(h, Array.from({ length: 200 }, (_, i) => item({ id: i + 1, course_name: '課'.repeat(200), title: '😀'.repeat(300) })));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, counts({ coursesCreated: 1, tasksCreated: 200 }));
    const before = h.db.stats.calls;
    assert.equal((await send(h, Array.from({ length: 201 }, () => item()))).statusCode, 413);
    assert.equal(h.db.stats.calls, before);
});

test('identities are scoped to owners/courses and never merge same-name manual courses', async () => {
    const manualId = new ObjectId();
    const h = fixture({ courses: [{ _id: manualId, owner: alice, name: 'Course' }] });
    await send(h, [item(), item({ course_id: 20002 })]);
    await send(h, [item()], bob);
    assert.equal(h.db.rows('courses').length, 4);
    assert.equal(h.db.rows('tasks').length, 3);
    assert.equal(h.db.rows('tasks').filter(task => task.owner === bob).length, 1);
    assert.ok(h.db.rows('tasks').every(task => !task.course_id.equals(manualId)));
    const res = await send(h, [item({ title: 'Alice only' })]);
    assert.deepEqual(res.body, counts({ tasksUpdated: 1 }));
    assert.equal(h.db.rows('tasks').find(task => task.owner === bob).title, 'Homework');
});

test('source disappearance does not delete tasks; deleting and reimporting a course rebuilds its tasks', async () => {
    const h = fixture();
    await send(h, [item(), item({ id: 10002 })]);
    await send(h, [item()]);
    assert.equal(h.db.rows('tasks').length, 2);
    const id = String(h.db.rows('courses')[0]._id);
    assert.equal((await h.request('course', 'delete', '/', { course_id: id })).statusCode, 200);
    assert.equal(h.db.rows('tasks').length, 0);
    assert.deepEqual((await send(h, [item()])).body, counts({ coursesCreated: 1, tasksCreated: 1 }));
});

test('editing an imported task course/type is allowed and reimport recreates its original identity', async () => {
    const h = fixture();
    await send(h, [item()]);
    const taskId = String(h.db.rows('tasks')[0]._id);
    const newCourse = await h.request('course', 'post', '/new/', {course_name: 'Manual target', expected_user_email: alice});
    assert.equal((await h.request('task', 'patch', '/', { task_id: taskId, course_id: newCourse.body.course_id, type: 'test', description: 'moved notes' })).statusCode, 200);
    assert.deepEqual((await send(h, [item()])).body, counts({ tasksCreated: 1 }));
    assert.equal(h.db.rows('tasks').length, 2);
    assert.equal(h.db.rows('tasks').find(task => String(task._id) === taskId).description, 'moved notes');
});

test('a failed item rolls back its course while earlier committed items survive and the batch is retryable', async () => {
    const h = fixture();
    const error = new Error('private database failure');
    h.db.beforeNext('tasks', 'updateOne', () => {
        h.db.beforeNext('tasks', 'updateOne', () => h.db.failNext('tasks', 'updateOne', error));
    });
    const batch = [item(), item({ id: 10002, course_id: 20002 })];
    const failed = await send(h, batch);
    assert.equal(failed.statusCode, 500);
    assert.deepEqual(failed.body, { error: 'IMPORT_FAILED', message: 'ServerError', partialImportPossible: true });
    assert.deepEqual(h.logs, [[error]]);
    assert.equal(h.db.rows('courses').length, 1);
    assert.equal(h.db.rows('tasks').length, 1);
    const retry = await send(h, batch);
    assert.deepEqual(retry.body, counts({ coursesCreated: 1, tasksCreated: 1, tasksUnchanged: 1 }));
    assert.equal(h.db.rows('tasks').length, 2);
});

test('duplicate-key failures retry in a fresh transaction and stop after three attempts', async () => {
    const h = fixture();
    h.db.failNext('tasks', 'updateOne', Object.assign(new Error('concurrent insert'), { code: 11000 }));
    assert.deepEqual((await send(h, [item()])).body, counts({ coursesCreated: 1, tasksCreated: 1 }));
    assert.equal(h.db.stats.sessions, 2);
    assert.equal(h.db.stats.aborts, 1);
    assert.equal(h.db.rows('courses').length, 1);
    const failing = fixture();
    for (let i = 0; i < 3; i++) failing.db.failNext('courses', 'updateOne', Object.assign(new Error('duplicate'), { code: 11000 }));
    assert.equal((await send(failing, [item()])).statusCode, 500);
    assert.equal(failing.db.stats.sessions, 3);
    assert.equal(failing.db.rows('tasks').length, 0);
});

test('startup indexes match the PR partial unique keys and leave manual documents outside the index', async () => {
    const h = fixture();
    await ensureTronclassIndexes(h.db.client.db('isolated-test'));
    assert.deepEqual(h.db.indexes.map(index => [index.name, index.keys, index.options]), [
        ['courses', { owner: 1, source: 1, externalCourseId: 1 }, { unique: true, partialFilterExpression: { source: 'tronclass', externalCourseId: { $type: 'string' } } }],
        ['tasks', { owner: 1, source: 1, course_id: 1, type: 1, externalId: 1 }, { unique: true, partialFilterExpression: { source: 'tronclass', externalId: { $type: 'string' } } }],
    ]);
});

test('import requires a valid session and an exact trusted origin before accessing data', async () => {
    const h = fixture();
    for (const requestSession of [undefined, {}, { isLogin: true }, { isLogin: true, userId: {} }]) {
        assert.equal((await h.request('import', 'post', '/tronclass', {}, requestSession ?? {}, headers)).statusCode, 401);
    }
    for (const requestHeaders of [{}, { Origin: 'https://evil.example' }, { Origin: 'null', Referer: 'http://localhost:3000/import.html' }]) {
        assert.equal((await send(h, [], alice, requestHeaders)).statusCode, 403);
    }
    assert.equal((await send(h, [], alice, { Referer: 'http://localhost:3000/import.html' })).statusCode, 200);
    assert.equal(h.db.stats.calls, 0);
});

test('HTTP import supports real login cookies, its scoped 256 KiB parser and sanitized JSON errors', async t => {
    const password = 'test-password';
    const h = fixture({ users: [{ email: alice, passwdHash: await bcrypt.hash(password, 4) }] });
    const client = await httpClient(t, h.app());
    assert.equal((await client.request('/import/tronclass', { method: 'POST', headers, body: { items: [] } })).status, 401);
    await client.request('/login/', { method: 'POST', headers, body: { email: alice, password } });
    const imported = await client.request('/import/tronclass', { method: 'POST', headers, body: { items: [item()], ignored: 'a'.repeat(110 * 1024) } });
    assert.equal(imported.status, 200);
    assert.deepEqual(imported.body, counts({ coursesCreated: 1, tasksCreated: 1 }));
    const calls = h.db.stats.calls;
    const oversized = await client.request('/import/tronclass', { method: 'POST', headers, body: { items: [], ignored: 'a'.repeat(256 * 1024) } });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.body.error, 'PAYLOAD_TOO_LARGE');
    const multibyte = await client.request('/import/tronclass', { method: 'POST', headers, body: { items: [], ignored: '課'.repeat(100 * 1024) } });
    assert.equal(multibyte.status, 413);
    const unsupported = await fetch(`${client.base}/import/tronclass`, { method: 'POST', headers: { ...headers, Cookie: client.cookie(), 'Content-Type': 'application/json; charset=iso-8859-1' }, body: '{}', signal: AbortSignal.timeout(5000) });
    assert.equal(unsupported.status, 415);
    assert.equal((await unsupported.json()).error, 'UNSUPPORTED_ENCODING');
    const malformed = await fetch(`${client.base}/import/tronclass`, { method: 'POST', headers: { ...headers, Cookie: client.cookie(), 'Content-Type': 'application/json' }, body: '{', signal: AbortSignal.timeout(5000) });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'INVALID_JSON', message: 'invalid JSON' });
    assert.equal(h.db.stats.calls, calls);
    assert.deepEqual(h.logs, []);
});
