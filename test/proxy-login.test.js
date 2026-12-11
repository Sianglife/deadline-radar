const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { alice, fixture, httpClient } = require('../test-support/fixture');

const origin = 'https://deadline-radar.onrender.com';
const identity = { email: alice, password: 'example-password' };

async function loginClient(t, env) {
    const passwdHash = await bcrypt.hash(identity.password, 4);
    const h = fixture({ users: [{ email: alice, name: 'Alice', preference: 3, passwdHash }] }, env);
    return httpClient(t, h.app());
}

test('production HTTPS proxy login issues a Secure cookie that authenticates /user', async t => {
    const client = await loginClient(t, { NODE_ENV: 'production', APP_ORIGIN: origin });
    const headers = { Origin: origin, 'X-Forwarded-Proto': 'https' };
    assert.equal((await client.request('/user', { headers })).status, 403);

    // The HTTP test connection represents the hop from Render's TLS proxy to Express.
    const login = await client.request('/login/', { method: 'POST', headers, body: identity });
    assert.equal(login.status, 200);
    assert.deepEqual(login.body, { message: 'success' });
    const cookie = login.headers.get('set-cookie');
    assert.ok(cookie, 'HTTPS proxy login must send a session cookie');
    assert.match(cookie, /^session=[^;]+;/);
    assert.match(cookie, /; Secure(?:;|$)/);
    assert.match(cookie, /; HttpOnly(?:;|$)/);
    assert.match(cookie, /; SameSite=Lax(?:;|$)/);
    assert.match(cookie, /; Path=\/(?:;|$)/);

    // httpClient retains the returned session ID, like the browser through the proxy.
    const user = await client.request('/user', { headers });
    assert.equal(user.status, 200);
    assert.deepEqual(user.body, {
        message: 'OK', userData: { email: alice, name: 'Alice', preference: 3 },
    });
});

for (const protocol of [undefined, 'http']) {
    test(`production login without HTTPS does not issue a cookie (X-Forwarded-Proto: ${protocol ?? 'absent'})`, async t => {
        const client = await loginClient(t, { NODE_ENV: 'production', APP_ORIGIN: origin });
        const headers = { Origin: origin };
        if (protocol !== undefined) headers['X-Forwarded-Proto'] = protocol;

        const login = await client.request('/login/', { method: 'POST', headers, body: identity });
        assert.equal(login.status, 200);
        assert.deepEqual(login.body, { message: 'success' });
        assert.equal(login.headers.get('set-cookie'), null);
        assert.equal(client.cookie(), '');
        const user = await client.request('/user', { headers });
        assert.equal(user.status, 403);
        assert.deepEqual(user.body, { message: 'please login first' });
    });
}

test('development HTTP login still issues a cookie that authenticates /user', async t => {
    const client = await loginClient(t, { NODE_ENV: 'development', APP_ORIGIN: 'http://localhost:3000' });
    const login = await client.request('/login/', {
        method: 'POST', headers: { Origin: 'http://localhost:3000' }, body: identity,
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie');
    assert.ok(cookie);
    assert.doesNotMatch(cookie, /; Secure(?:;|$)/);
    const user = await client.request('/user');
    assert.equal(user.status, 200);
    assert.equal(user.body.userData.email, alice);
});
