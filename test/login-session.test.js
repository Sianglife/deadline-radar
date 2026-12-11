const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const test = require('node:test');
const bcrypt = require('bcrypt');
const session = require('express-session');
const { alice, bob, fixture, httpClient } = require('../test-support/fixture');

const identity = { email: alice, password: 'session-test-password' };
const originHeaders = { Origin: 'http://localhost:3000' };

async function anonymousClient(t) {
    const passwdHash = await bcrypt.hash(identity.password, 4);
    const h = fixture({ users: [{ email: alice, passwdHash }] });
    const store = new session.MemoryStore();
    // Seed an actual stored anonymous session with a correctly signed cookie.
    const oldId = 'known-anonymous-session';
    await new Promise((resolve, reject) => store.set(oldId, {
        cookie: { originalMaxAge: 86400000, expires: new Date(Date.now() + 86400000), httpOnly: true, path: '/' },
        anonymousMarker: 'must not survive authentication',
    }, err => err ? reject(err) : resolve()));
    const signature = createHmac('sha256', 'isolated-test-secret').update(oldId).digest('base64').replace(/=+$/, '');
    const oldCookie = `session=${encodeURIComponent(`s:${oldId}.${signature}`)}`;
    const client = await httpClient(t, h.app({ sessionStore: store }));
    return { h, store, oldId, oldCookie, client };
}

test('login replaces an existing anonymous session, authenticates the new cookie and invalidates the old one', async t => {
    const { h, store, oldId, oldCookie, client } = await anonymousClient(t);
    const login = await client.request('/login/', {
        method: 'POST', headers: { ...originHeaders, Cookie: oldCookie }, body: identity,
    });
    assert.equal(login.status, 200);
    assert.deepEqual(login.body, { message: 'success' });
    assert.ok(login.headers.get('set-cookie'));
    assert.notEqual(client.cookie(), oldCookie);
    assert.equal(store.sessions[oldId], undefined, 'the old session must be destroyed');
    const ids = Object.keys(store.sessions);
    assert.equal(ids.length, 1);
    assert.notEqual(ids[0], oldId);
    const authenticated = JSON.parse(store.sessions[ids[0]]);
    assert.equal(authenticated.isLogin, true);
    assert.equal(authenticated.userId, alice);
    assert.equal(authenticated.anonymousMarker, undefined);
    assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
    const user = await client.request('/user');
    assert.equal(user.status, 200);
    assert.equal(user.body.userData.email, alice);
    assert.deepEqual(h.logs, []);
});

test('invalid credentials leave the anonymous session unauthenticated without regenerating it', async t => {
    const { h, store, oldId, oldCookie, client } = await anonymousClient(t);
    const destroy = t.mock.method(store, 'destroy');
    const set = t.mock.method(store, 'set');
    for (const body of [{ ...identity, email: bob }, { ...identity, password: 'wrong' }]) {
        const login = await client.request('/login/', {
            method: 'POST', headers: { ...originHeaders, Cookie: oldCookie }, body,
        });
        assert.equal(login.status, 403);
        assert.deepEqual(login.body, { message: 'login failed' });
        assert.equal(login.headers.get('set-cookie'), null);
        assert.equal(JSON.parse(store.sessions[oldId]).isLogin, undefined);
    }
    assert.equal(destroy.mock.callCount(), 0);
    assert.equal(set.mock.callCount(), 0);
    assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
    assert.deepEqual(h.logs, []);
});

for (const operation of ['destroy', 'set']) {
    test(`login session ${operation} failure returns 500 without issuing a cookie or granting access and permits retry`, async t => {
        const { h, store, oldCookie, client } = await anonymousClient(t);
        const error = new Error(`private session ${operation} failure`);
        const failure = t.mock.method(store, operation, (...args) => {
            setImmediate(() => args.at(-1)(error));
        });
        const failed = await client.request('/login/', {
            method: 'POST', headers: { ...originHeaders, Cookie: oldCookie }, body: identity,
        });
        assert.equal(failed.status, 500);
        assert.deepEqual(failed.body, { message: 'ServerError' });
        assert.equal(failed.headers.get('set-cookie'), null);
        assert.equal(failure.mock.callCount(), 1, 'the response must not retry a failed session operation');
        assert.equal(Object.values(store.sessions).some(value => JSON.parse(value).isLogin), false);
        assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
        assert.equal((await client.request('/user')).status, 403);
        assert.deepEqual(h.logs, [[error]]);

        failure.mock.restore();
        const retry = await client.request('/login/', {
            method: 'POST', headers: { ...originHeaders, Cookie: oldCookie }, body: identity,
        });
        assert.equal(retry.status, 200);
        assert.ok(retry.headers.get('set-cookie'));
        assert.notEqual(client.cookie(), oldCookie);
        assert.equal((await client.request('/user')).status, 200);
        assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
    });
}
