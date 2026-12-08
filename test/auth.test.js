const assert = require('node:assert/strict');
const test = require('node:test');
const auth = require('../lib/auth');
const { fixture } = require('../test-support/fixture');

test('auth calls next only for an authenticated session', () => {
    let calls = 0;
    auth({ session: { isLogin: true } }, {}, () => { calls++; });
    assert.equal(calls, 1);
});

const protectedRoutes = [
    ['user', 'get', '/user'],
    ['course', 'get', '/'], ['course', 'post', '/new/'], ['course', 'patch', '/'], ['course', 'delete', '/'],
    ['task', 'get', '/'], ['task', 'post', '/add'], ['task', 'patch', '/'], ['task', 'delete', '/'],
    ['preference', 'post', '/name/'], ['preference', 'post', '/countdown/'],
];
for (const [name, method, route] of protectedRoutes) {
    test(`${name} ${method.toUpperCase()} ${route} rejects anonymous requests before accessing data`, async () => {
        const h = fixture();
        const res = await h.request(name, method, route, {}, {});
        assert.equal(res.statusCode, 403);
        assert.deepEqual(res.body, { message: 'please login first' });
        assert.equal(h.db.stats.calls, 0);
        assert.equal(h.db.stats.sessions, 0);
    });
}
