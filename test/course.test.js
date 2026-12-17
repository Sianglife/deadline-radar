const assert = require('node:assert/strict');
const test = require('node:test');
const { alice, bob, fixture, loggedIn, ObjectId } = require('../test-support/fixture');

function seeded() {
    const own = new ObjectId(), other = new ObjectId(), foreign = new ObjectId();
    return { own, other, foreign, h: fixture({
        courses: [{ _id: own, owner: alice, name: 'Own' }, { _id: other, owner: alice, name: 'Other' }, { _id: foreign, owner: bob, name: 'Foreign' }],
        tasks: [{ _id: new ObjectId(), course_id: own, owner: alice }, { _id: new ObjectId(), course_id: own, owner: alice }, { _id: new ObjectId(), course_id: other, owner: alice }, { _id: new ObjectId(), course_id: foreign, owner: bob }],
    }) };
}

test('course creation trims its name and uses the session owner and timestamps', async () => {
    const h = fixture();
    const res = await h.request('course', 'post', '/new/', {
        course_name: ' Course ',
        expected_user_email: alice,
        owner: bob,
        createAt: 'forged'
    });
    assert.equal(res.statusCode, 200);
    const row = h.db.rows('courses')[0];
    assert.equal(res.body.course_id, String(row._id));
    assert.equal(row.name, 'Course');
    assert.equal(row.owner, alice);
    assert.ok(Number.isFinite(row.createAt.getTime()));
    assert.equal(row.updateAt, null);
});

test('course creation rejects missing or mismatched expected account', async () => {
    const h = fixture();

    const missingEmail = await h.request('course', 'post', '/new/', {
        course_name: 'Course'
    });

    assert.equal(missingEmail.statusCode, 409);

    const mismatchedEmail = await h.request('course', 'post', '/new/', {
        course_name: 'Course',
        expected_user_email: bob
    });

    assert.equal(mismatchedEmail.statusCode, 409);
    assert.equal(h.db.rows('courses').length, 0);
});

test('course lists contain only the current owner, including empty lists', async () => {
    const { h, own, other } = seeded();
    h.db.rows('courses')[0]._taskRevision = 3;
    const res = await h.request('course', 'get', '/');
    assert.deepEqual(res.body.courses.map(row => row._id), [String(own), String(other)]);
    assert.ok(res.body.courses.every(row => !Object.hasOwn(row, '_taskRevision')));
    assert.deepEqual((await h.request('course', 'get', '/', undefined, loggedIn('missing@example.com'))).body.courses, []);
});

test('course names and IDs reject malformed or missing input before accessing data', async () => {
    const h = fixture();
    for (const value of [undefined, null, '', '  ', 12, true, {}, []]) {
        assert.equal((await h.request('course', 'post', '/new/', { course_name: value })).statusCode, 400);
        assert.equal((await h.request('course', 'patch', '/', { course_id: new ObjectId().toHexString(), course_name: value })).statusCode, 400);
        for (const method of ['patch', 'delete']) {
            assert.equal((await h.request('course', method, '/', { course_id: value, course_name: 'Course' })).statusCode, 400);
        }
    }
    assert.equal((await h.request('course', 'delete', '/', { course_id: 'not-an-object-id' })).statusCode, 400);
    assert.equal(h.db.stats.calls, 0);
    assert.equal(h.db.stats.sessions, 0);
});

test('course updates change only the owned course and allowed fields', async () => {
    const { h, own } = seeded();
    const res = await h.request('course', 'patch', '/', { course_id: String(own), course_name: ' Renamed ', owner: bob });
    assert.equal(res.statusCode, 200);
    const row = h.db.rows('courses').find(row => row._id.equals(own));
    assert.equal(row.name, 'Renamed');
    assert.equal(row.owner, alice);
    assert.ok(Number.isFinite(row.updateAt.getTime()));
});

for (const method of ['patch', 'delete']) {
    test(`course ${method} returns 404 for missing and foreign IDs without modifying data`, async () => {
        const { h, foreign } = seeded();
        const before = h.db.snapshot();
        for (const id of [foreign, new ObjectId()]) {
            const res = await h.request('course', method, '/', { course_id: String(id), course_name: 'Changed' });
            assert.equal(res.statusCode, 404);
            assert.deepEqual(res.body, { message: 'course not found' });
        }
        assert.deepEqual(h.db.snapshot(), before);
        assert.equal(h.logs.length, 0);
        assert.equal(h.db.stats.ended, h.db.stats.sessions);
    });
}

test('course deletion removes all its owned tasks while retaining unrelated courses and tasks', async () => {
    const { h, own, other, foreign } = seeded();
    const res = await h.request('course', 'delete', '/', { course_id: String(own) });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(h.db.rows('courses').map(row => String(row._id)), [String(other), String(foreign)]);
    assert.deepEqual(h.db.rows('tasks').map(row => String(row.course_id)), [String(other), String(foreign)]);
    assert.equal(h.db.stats.commits, 1);
    assert.equal(h.db.stats.ended, 1);
});

for (const [name, operation] of [['tasks', 'deleteMany'], ['transaction', 'commit']]) {
    test(`a ${name}.${operation} failure rolls back both deletions and allows a later retry`, async () => {
        const { h, own } = seeded();
        const before = h.db.snapshot();
        const error = new Error('private failure');
        h.db.failNext(name, operation, error);
        const res = await h.request('course', 'delete', '/', { course_id: String(own) });
        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, { message: 'ServerError' });
        assert.deepEqual(h.logs, [[error]]);
        assert.deepEqual(h.db.snapshot(), before);
        assert.equal(h.db.stats.aborts, 1);
        assert.equal(h.db.stats.ended, 1);
        assert.equal((await h.request('course', 'delete', '/', { course_id: String(own) })).statusCode, 200);
        assert.equal(h.db.stats.ended, 2);
    });
}

test('stale settings cannot list, rename or delete courses owned by the new session', async () => {
    const { h, foreign } = seeded();
    const headers = { 'X-Expected-User-Email': alice };
    const body = { course_id: String(foreign), course_name: 'Changed' };
    for (const method of ['get', 'patch', 'delete']) {
        const res = await h.request('course', method, '/', method === 'get' ? undefined : body, loggedIn(bob), headers);
        assert.equal(res.statusCode, 409, method);
        assert.equal(res.body.courses, undefined);
    }
    assert.equal(h.db.rows('tasks').length, 4);
    const res = await h.request('course', 'get', '/', undefined, loggedIn(bob), { 'X-Expected-User-Email': bob });
    assert.deepEqual(res.body.courses.map(course => course.name), ['Foreign']);
});
