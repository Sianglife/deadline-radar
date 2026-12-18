const assert = require('node:assert/strict');
const test = require('node:test');
const { alice, bob, fixture, loggedIn, ObjectId } = require('../test-support/fixture');

function seeded() {
    const own = new ObjectId(), target = new ObjectId(), foreign = new ObjectId();
    const ownTask = new ObjectId(), foreignTask = new ObjectId();
    return { own, target, foreign, ownTask, foreignTask, h: fixture({
        courses: [{ _id: own, owner: alice }, { _id: target, owner: alice }, { _id: foreign, owner: bob }],
        tasks: [
            { _id: ownTask, owner: alice, course_id: own, title: 'Own', description: 'Original', type: 'homework', endTime: new Date('2026-12-01T00:00:00Z') },
            { _id: foreignTask, owner: bob, course_id: foreign, title: 'Foreign' },
        ],
    }) };
}
const fields = id => ({ title: 'Task', endTime: '2026-12-14T23:59:00+08:00', course_id: String(id), type: 'homework' });

test('task creation stores normalized fields, a Date, and the authenticated owner', async () => {
    const { h, own } = seeded();
    const res = await h.request('task', 'post', '/add', {
        ...fields(own), title: ' New task ', type: ' test ', course_id: ` ${String(own).toUpperCase()} `,
        description: ' preserve spaces ', owner: bob, updateAt: 'forged',
    });
    assert.equal(res.statusCode, 200);
    const row = h.db.rows('tasks').at(-1);
    assert.equal(res.body.task_id, String(row._id));
    assert.equal(row.title, 'New task');
    assert.equal(row.type, 'test');
    assert.equal(row.description, ' preserve spaces ');
    assert.equal(row.owner, alice);
    assert.ok(row.course_id.equals(own));
    assert.equal(row.endTime.toISOString(), '2026-12-14T15:59:00.000Z');
    assert.ok(Number.isFinite(row.createAt.getTime()));
    assert.equal(row.updateAt, null);
});

test('task descriptions may be omitted, empty, null or whitespace without losing their intended value', async () => {
    const { h, own } = seeded();
    for (const description of [undefined, null, '', '   ']) {
        const res = await h.request('task', 'post', '/add', { ...fields(own), description });
        assert.equal(res.statusCode, 200);
        assert.equal(h.db.rows('tasks').at(-1).description, description ?? '');
    }
});

test('task lists contain only the authenticated owner and support empty results', async () => {
    const { h, ownTask } = seeded();
    const res = await h.request('task', 'get', '/');
    assert.deepEqual(res.body.tasks.map(row => row._id), [String(ownTask)]);
    assert.deepEqual((await h.request('task', 'get', '/', undefined, loggedIn('missing@example.com'))).body.tasks, []);
});

test('task requests from a stale page cannot read or modify the active account', async () => {
    const { h, foreign, foreignTask } = seeded();
    const session = loggedIn(bob);
    const staleHeaders = { 'X-Expected-User-Email': alice };
    const taskId = { task_id: String(foreignTask) };
    const requests = [
        ['get', '/', undefined],
        ['post', '/add', fields(foreign)],
        ['patch', '/', { ...taskId, title: 'Changed' }],
        ['delete', '/', taskId]
    ];

    for (const [method, path, body] of requests) {
        const response = await h.request('task', method, path, body, session, staleHeaders);
        assert.equal(response.statusCode, 409, method);
        assert.deepEqual(response.body, { message: 'account changed, please reload' });
    }
    assert.equal(h.db.rows('tasks').length, 2);
    const response = await h.request('task', 'get', '/', undefined, session, { 'X-Expected-User-Email': bob });
    assert.deepEqual(response.body.tasks.map(task => task.title), ['Foreign']);
});

test('task creation rejects invalid required fields, descriptions, enums and ObjectIds before data access', async () => {
    const { h, own } = seeded();
    for (const field of ['title', 'course_id', 'type']) {
        for (const value of [undefined, null, '', '  ', {}, [], 1, true]) {
            assert.equal((await h.request('task', 'post', '/add', { ...fields(own), [field]: value })).statusCode, 400, `${field}: ${JSON.stringify(value)}`);
        }
    }
    for (const description of [{}, [], 1, true]) {
        const res = await h.request('task', 'post', '/add', { ...fields(own), description });
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.message, 'invalid description');
    }
    for (const change of [{ type: 'quiz' }, { course_id: 'not-an-id' }, { course_id: '123456789012' }]) {
        assert.equal((await h.request('task', 'post', '/add', { ...fields(own), ...change })).statusCode, 400);
    }
    assert.equal(h.db.stats.calls, 0);
});

test('task creation rejects missing and foreign courses without inserting tasks', async () => {
    const { h, foreign } = seeded();
    const before = h.db.snapshot();
    for (const courseId of [foreign, new ObjectId()]) {
        const res = await h.request('task', 'post', '/add', fields(courseId));
        assert.equal(res.statusCode, 400);
        assert.deepEqual(res.body, { message: 'course_id not found' });
    }
    assert.deepEqual(h.db.snapshot(), before);
});

test('task PATCH updates allowed fields, checks the new course owner and ignores forged ownership', async () => {
    const { h, ownTask, target } = seeded();
    const res = await h.request('task', 'patch', '/', {
        task_id: String(ownTask), title: ' Updated ', endTime: '2027-01-01T00:00:00Z',
        course_id: String(target), description: null, type: ' test ', owner: bob,
    });
    assert.equal(res.statusCode, 200);
    const row = h.db.rows('tasks')[0];
    assert.equal(row.title, 'Updated');
    assert.equal(row.description, '');
    assert.equal(row.type, 'test');
    assert.equal(row.owner, alice);
    assert.ok(row.course_id.equals(target));
    assert.equal(row.endTime.toISOString(), '2027-01-01T00:00:00.000Z');
    assert.ok(Number.isFinite(row.updateAt.getTime()));
});

test('task PATCH rejects empty changes and invalid field values before data access', async () => {
    const { h, ownTask } = seeded();
    const base = { task_id: String(ownTask) };
    for (const change of [{}, { owner: bob }, { $set: { owner: bob } }, { title: null }, { title: '  ' }, { description: {} }, { type: 'quiz' }, { type: null }, { course_id: null }, { course_id: 'bad' }]) {
        assert.equal((await h.request('task', 'patch', '/', { ...base, ...change })).statusCode, 400, JSON.stringify(change));
    }
    assert.equal(h.db.stats.calls, 0);
});

test('task PATCH cannot move tasks to missing or foreign courses', async () => {
    const { h, ownTask, foreign } = seeded();
    const before = h.db.snapshot();
    for (const id of [foreign, new ObjectId()]) {
        const res = await h.request('task', 'patch', '/', { task_id: String(ownTask), course_id: String(id) });
        assert.equal(res.statusCode, 400);
        assert.deepEqual(res.body, { message: 'course_id not found' });
    }
    assert.deepEqual(h.db.snapshot(), before);
});

for (const method of ['patch', 'delete']) {
    test(`task ${method} rejects invalid IDs and cannot modify foreign or missing tasks`, async () => {
        const { h, foreignTask } = seeded();
        const before = h.db.snapshot();
        for (const task_id of [undefined, null, {}, [], 12, '', 'bad', '123456789012']) {
            assert.equal((await h.request('task', method, '/', { task_id, title: 'Updated' })).statusCode, 400);
        }
        for (const task_id of [String(foreignTask), String(new ObjectId())]) {
            const res = await h.request('task', method, '/', { task_id, title: 'Updated' });
            assert.equal(res.statusCode, 404);
            assert.deepEqual(res.body, { message: 'task not found' });
        }
        assert.deepEqual(h.db.snapshot(), before);
    });
}

test('task deletion removes only the owned task', async () => {
    const { h, ownTask, foreignTask } = seeded();
    assert.equal((await h.request('task', 'delete', '/', { task_id: String(ownTask) })).statusCode, 200);
    assert.deepEqual(h.db.rows('tasks').map(row => String(row._id)), [String(foreignTask)]);
});

for (const mode of ['add', 'move']) {
    const operation = mode === 'add' ? 'insertOne' : 'updateOne';
    const write = (h, target, ownTask) => mode === 'add'
        ? h.request('task', 'post', '/add', fields(target))
        : h.request('task', 'patch', '/', { task_id: String(ownTask), course_id: String(target) });

    test(`course deletion removes a task whose ${mode} transaction already committed`, async () => {
        const { h, target, ownTask } = seeded();
        assert.equal((await write(h, target, ownTask)).statusCode, 200);
        const deleted = await h.request('course', 'delete', '/', { course_id: String(target) });
        assert.equal(deleted.statusCode, 200);
        assert.equal(h.db.rows('courses').some(course => course._id.equals(target)), false);
        const orphans = h.db.rows('tasks').filter(task => !h.db.rows('courses').some(course => course._id.equals(task.course_id)));
        assert.equal(orphans.length, 0, 'task references must remain valid');
    });

    test(`task ${mode} rejects a course whose deletion already committed`, async () => {
        const { h, target, ownTask } = seeded();
        assert.equal((await h.request('course', 'delete', '/', { course_id: String(target) })).statusCode, 200);
        const before = h.db.snapshot();
        const res = await write(h, target, ownTask);
        assert.equal(res.statusCode, 400);
        assert.deepEqual(res.body, { message: 'course_id not found' });
        assert.deepEqual(h.db.snapshot(), before);
        assert.equal(h.logs.length, 0);
    });

    for (const [name, command] of [['tasks', operation], ['transaction', 'commit']]) {
        test(`task ${mode} rolls back the course and task on ${name}.${command} failure`, async () => {
            const { h, target, ownTask } = seeded();
            const before = h.db.snapshot();
            const error = new Error('private transactional task write failure');
            h.db.failNext(name, command, error);
            const res = await write(h, target, ownTask);
            assert.equal(res.statusCode, 500);
            assert.deepEqual(res.body, { message: 'ServerError' });
            assert.deepEqual(h.logs, [[error]]);
            assert.deepEqual(h.db.snapshot(), before);
            assert.equal(h.db.stats.aborts, 1);
            assert.equal(h.db.stats.ended, 1);
            assert.equal((await write(h, target, ownTask)).statusCode, 200);
            assert.equal(h.db.stats.commits, 1);
            assert.equal(h.db.stats.ended, 2);
        });
    }
}

test('moving a missing or foreign task rolls back the course write', async () => {
    const { h, target, foreignTask } = seeded();
    const before = h.db.snapshot();
    for (const task of [new ObjectId(), foreignTask]) {
        const res = await h.request('task', 'patch', '/', { task_id: String(task), course_id: String(target) });
        assert.equal(res.statusCode, 404);
        assert.deepEqual(res.body, { message: 'task not found' });
        assert.deepEqual(h.db.snapshot(), before);
    }
    assert.equal(h.logs.length, 0);
});
