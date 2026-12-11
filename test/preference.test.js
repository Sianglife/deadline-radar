const assert = require('node:assert/strict');
const test = require('node:test');
const { alice, bob, fixture, loggedIn } = require('../test-support/fixture');

const seed = () => ({ users: [{ email: alice, name: 'Alice', preference: 3 }, { email: bob, name: 'Bob', preference: 7 }] });

test('countdown accepts integers from 0 to 7 and numeric strings for the session owner', async () => {
    const h = fixture(seed());
    for (const value of [0, 4, ' 5 ', 7, '7']) {
        const res = await h.request('preference', 'post', '/countdown/', { new_countdown: value, email: bob });
        assert.equal(res.statusCode, 200);
        const [own, other] = h.db.rows('users');
        assert.equal(own.preference, Number(value));
        assert.ok(Number.isFinite(own.updateAt.getTime()));
        assert.equal(other.preference, 7);
    }
});

test('countdown rejects missing, blank, invalid types, fractional, over-seven and unsafe values', async () => {
    const h = fixture(seed());
    for (const value of [undefined, null, '', '  ', {}, [], true, -1, 0.5, 8, '8', Number.MAX_SAFE_INTEGER, String(Number.MAX_SAFE_INTEGER), NaN, Infinity, '-1', '0.5', 'bad', Number.MAX_SAFE_INTEGER + 1]) {
        const res = await h.request('preference', 'post', '/countdown/', { new_countdown: value });
        assert.equal(res.statusCode, 400, String(value));
        assert.deepEqual(res.body, { message: 'invalid new_countdown' });
    }
    assert.equal(h.db.stats.calls, 0);
    assert.deepEqual(h.db.rows('users'), seed().users);
});

test('name updates trim whitespace and cannot modify another account', async () => {
    const h = fixture(seed());
    const res = await h.request('preference', 'post', '/name/', { new_name: ' 新名字 ', email: bob });
    assert.equal(res.statusCode, 200);
    assert.equal(h.db.rows('users')[0].name, '新名字');
    assert.ok(Number.isFinite(h.db.rows('users')[0].updateAt.getTime()));
    assert.equal(h.db.rows('users')[1].name, 'Bob');
});

test('name updates reject empty names and non-string values without database access', async () => {
    const h = fixture(seed());
    for (const value of [undefined, null, '', '  ', 123, true, {}, []]) {
        const res = await h.request('preference', 'post', '/name/', { new_name: value });
        assert.equal(res.statusCode, 400);
        assert.deepEqual(res.body, { message: 'invalid new_name' });
    }
    assert.equal(h.db.stats.calls, 0);
});

for (const [route, body] of [['/name/', { new_name: 'Changed' }], ['/countdown/', { new_countdown: 0 }]]) {
    test(`${route} handles a missing user and asynchronous database failure`, async () => {
        const h = fixture(seed());
        const missing = await h.request('preference', 'post', route, body, loggedIn('missing@example.com'));
        assert.equal(missing.statusCode, 404);
        assert.deepEqual(missing.body, { message: 'user not found' });
        assert.deepEqual(h.db.rows('users'), seed().users);
        const error = new Error('private update error');
        h.db.failNext('users', 'updateOne', error);
        const failed = await h.request('preference', 'post', route, body);
        assert.equal(failed.statusCode, 500);
        assert.deepEqual(failed.body, { message: 'ServerError' });
        assert.deepEqual(h.logs, [[error]]);
    });
}
