const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const session = require('express-session');
const { alice, fixture, httpClient } = require('../test-support/fixture');
const originHeaders = { Origin: 'http://localhost:3000' };

for (const [condition, secret] of [['unset', undefined], ['empty', ''], ['whitespace only', '   ']]) {
    test(`app refuses to start when SESSION_SECRET is ${condition}`, () => {
        const h = fixture({}, { SESSION_SECRET: secret });
        assert.throws(() => h.app(), /SESSION_SECRET must be set before starting the server/);
    });
}

test('unknown paths return the custom 404 page without exposing a stack trace', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    const res = await client.request('/does-not-exist');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.doesNotMatch(res.text, /NotFoundError:|at Layer\.|node_modules/);
    assert.equal(h.logs.length, 0);
});

test('malformed JSON returns 400 without executing a route or exposing the parser exception', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    const response = await fetch(`${client.base}/signup/`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{', signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /SyntaxError:|JSON\.parse|node_modules/);
    assert.equal(h.db.stats.calls, 0);
    assert.equal(h.logs.length, 0);
});

test('session middleware failures reach the shared sanitized 500 response', async t => {
    const h = fixture();
    const error = new Error('private session store hostname');
    const client = await httpClient(t, h.app({ sessionError: error }));
    const res = await client.request('/user');
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { message: 'ServerError' });
    assert.deepEqual(h.logs, [[error]]);
    assert.equal(h.db.stats.calls, 0);
});

test('failed login session persistence returns ServerError without a cookie and allows a later retry', async t => {
    const identity = { email: alice, password: 'example-password' };
    const passwdHash = await bcrypt.hash(identity.password, 4);
    const h = fixture({ users: [{ email: alice, passwdHash }] });
    const store = new session.MemoryStore();
    const error = new Error('private session storage failure');
    const originalSet = store.set;
    let writes = 0;
    t.mock.method(store, 'set', function (id, value, callback) {
        writes++;
        if (writes === 1) return setImmediate(() => callback(error));
        return originalSet.call(this, id, value, callback);
    });
    const client = await httpClient(t, h.app({ sessionStore: store }));

    const failed = await client.request('/login/', { method: 'POST', headers: originHeaders, body: identity });
    assert.equal(failed.status, 500);
    assert.deepEqual(failed.body, { message: 'ServerError' });
    assert.equal(failed.headers.get('set-cookie'), null);
    assert.deepEqual(h.logs, [[error]]);
    assert.equal(writes, 1, 'the response must not retry saving the failed login');
    assert.equal((await client.request('/user')).status, 403);

    const retry = await client.request('/login/', { method: 'POST', headers: originHeaders, body: identity });
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body, { message: 'success' });
    assert.ok(retry.headers.get('set-cookie'));
    // express-session may also save the regenerated session when ending the response.
    const writesAfterLogin = writes;
    assert.ok(writesAfterLogin > 1, 'the retry must persist the new login');
    const user = await client.request('/user');
    assert.equal(user.status, 200);
    assert.equal(user.body.userData.email, alice);
    assert.equal(writes, writesAfterLogin, 'reading the user must not rewrite the login');
    assert.deepEqual(h.logs, [[error]]);
});

test('HTTP requests can create, update, list and delete a course and its tasks using the login cookie', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    const identity = { email: alice, password: 'example-password' };
    assert.equal((await client.request('/signup/', { method: 'POST', body: { ...identity, name: 'Alice', preference: 3 } })).status, 200);
    assert.equal((await client.request('/login/', { method: 'POST', headers: originHeaders, body: identity })).status, 200);
    const course = await client.request('/course/new/', { method: 'POST', body: {course_name: 'Course', expected_user_email: alice} });
    assert.equal(course.status, 200);
    const course_id = course.body.course_id;
    const task = await client.request('/task/add', { method: 'POST', body: { course_id, title: 'Task', type: 'homework', endTime: '2026-12-14T23:59:00+08:00' } });
    assert.equal(task.status, 200);
    assert.equal((await client.request('/task/', { method: 'PATCH', body: { task_id: task.body.task_id, title: 'Updated' } })).status, 200);
    assert.equal((await client.request('/task/')).body.tasks[0].title, 'Updated');
    assert.equal((await client.request('/course/', { method: 'PATCH', body: { course_id, course_name: 'Renamed' } })).status, 200);
    assert.equal((await client.request('/course/')).body.courses[0].name, 'Renamed');
    assert.equal((await client.request('/prefer/name/', { method: 'POST', body: { new_name: 'Renamed user', expected_user_email: alice } })).status, 200);
    assert.equal((await client.request('/prefer/countdown/', { method: 'POST', body: { new_countdown: 0 , expected_user_email: alice } })).status, 200);
    const user = (await client.request('/user')).body.userData;
    assert.equal(user.name, 'Renamed user');
    assert.equal(user.preference, 0);
    assert.equal((await client.request('/course/', { method: 'DELETE', body: { course_id } })).status, 200);
    assert.deepEqual((await client.request('/task/')).body.tasks, []);
    assert.deepEqual((await client.request('/course/')).body.courses, []);
});

test('unauthenticated homepage requests redirect through the canonical URL to login', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());

    const index = await client.request('/index.html', { redirect: 'manual' });
    assert.equal(index.status, 302);
    assert.equal(index.headers.get('location'), '/');

    const response = await client.request('/', { redirect: 'manual' });

    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/login.html');

    const loginPage = await client.request('/login.html', { redirect: 'manual' });
    assert.equal(loginPage.status, 200);
});

test('authenticated homepage requests serve the homepage', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    const identity = { email: alice, password: 'example-password' };
    const passwdHash = await bcrypt.hash(identity.password, 4);

    h.db.rows('users').push({
        email: alice,
        passwdHash,
        name: 'Alice',
        preference: 3,
    });

    const login = await client.request('/login/', {
        method: 'POST',
        headers: originHeaders,
        body: identity,
    });

    assert.equal(login.status, 200);

    const loginPage = await client.request('/login.html', { redirect: 'manual' });
    assert.equal(loginPage.status, 302);
    assert.equal(loginPage.headers.get('location'), '/');

    const response = await client.request('/index.html');

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(response.text, /Deadline Radar/);
});
