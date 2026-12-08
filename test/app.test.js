const assert = require('node:assert/strict');
const test = require('node:test');
const { alice, fixture, httpClient } = require('../test-support/fixture');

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

test('HTTP requests can create, update, list and delete a course and its tasks using the login cookie', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    const identity = { email: alice, password: 'example-password' };
    assert.equal((await client.request('/signup/', { method: 'POST', body: { ...identity, name: 'Alice', preference: 3 } })).status, 200);
    assert.equal((await client.request('/login/', { method: 'POST', body: identity })).status, 200);
    const course = await client.request('/course/new/', { method: 'POST', body: { course_name: 'Course' } });
    assert.equal(course.status, 200);
    const course_id = course.body.course_id;
    const task = await client.request('/task/add', { method: 'POST', body: { course_id, title: 'Task', type: 'homework', endTime: '2026-12-14T23:59:00+08:00' } });
    assert.equal(task.status, 200);
    assert.equal((await client.request('/task/', { method: 'PATCH', body: { task_id: task.body.task_id, title: 'Updated' } })).status, 200);
    assert.equal((await client.request('/task/')).body.tasks[0].title, 'Updated');
    assert.equal((await client.request('/course/', { method: 'PATCH', body: { course_id, course_name: 'Renamed' } })).status, 200);
    assert.equal((await client.request('/course/')).body.courses[0].name, 'Renamed');
    assert.equal((await client.request('/prefer/name/', { method: 'POST', body: { new_name: 'Renamed user' } })).status, 200);
    assert.equal((await client.request('/prefer/countdown/', { method: 'POST', body: { new_countdown: 0 } })).status, 200);
    const user = (await client.request('/user')).body.userData;
    assert.equal(user.name, 'Renamed user');
    assert.equal(user.preference, 0);
    assert.equal((await client.request('/course/', { method: 'DELETE', body: { course_id } })).status, 200);
    assert.deepEqual((await client.request('/task/')).body.tasks, []);
    assert.deepEqual((await client.request('/course/')).body.courses, []);
});
