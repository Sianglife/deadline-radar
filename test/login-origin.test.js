const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const session = require('express-session');
const { alice, fixture, httpClient } = require('../test-support/fixture');

const origin = 'https://radar.example.com';
const identity = { email: alice, password: 'login-origin-test-password' };

test('login rejects untrusted or missing form sources before account lookup or session writes', async t => {
    const passwdHash = await bcrypt.hash(identity.password, 4);
    const h = fixture({ users: [{ email: alice, passwdHash }] }, { APP_ORIGIN: origin });
    const store = new session.MemoryStore();
    const writes = t.mock.method(store, 'set');
    const client = await httpClient(t, h.app({ sessionStore: store }));
    for (const headers of [
        {},
        { Origin: 'https://attacker.example' },
        { Origin: 'null', Referer: `${origin}/login` },
        { Origin: 'invalid', Referer: `${origin}/login` },
        { Origin: 'https://attacker.example', Referer: `${origin}/login` },
        { Referer: 'https://attacker.example/login' },
    ]) {
        const response = await fetch(`${client.base}/login/`, {
            method: 'POST', headers, body: new URLSearchParams(identity), signal: AbortSignal.timeout(5000),
        });
        assert.equal(response.status, 403, JSON.stringify(headers));
        assert.deepEqual(await response.json(), { message: 'invalid request origin' });
        assert.equal(response.headers.get('set-cookie'), null);
        assert.equal(h.db.stats.calls, 0);
        assert.equal(writes.mock.callCount(), 0);
    }
    assert.equal((await client.request('/user')).status, 403);
    assert.deepEqual(h.logs, []);
});

for (const headers of [{ Origin: origin }, { Referer: `${origin}/login?next=tasks` }]) {
    for (const form of [false, true]) {
        test(`login accepts ${Object.keys(headers)[0]} with ${form ? 'form' : 'JSON'} credentials`, async t => {
            const passwdHash = await bcrypt.hash(identity.password, 4);
            const h = fixture({ users: [{ email: alice, passwdHash }] }, { APP_ORIGIN: origin });
            const client = await httpClient(t, h.app());
            const response = await fetch(`${client.base}/login/`, {
                method: 'POST',
                headers: { ...headers, ...(form ? {} : { 'Content-Type': 'application/json' }) },
                body: form ? new URLSearchParams(identity) : JSON.stringify(identity),
                signal: AbortSignal.timeout(5000),
            });
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), { message: 'success' });
            const cookie = response.headers.get('set-cookie');
            assert.ok(cookie);
            const user = await client.request('/user', { headers: { Cookie: cookie.split(';')[0] } });
            assert.equal(user.status, 200);
            assert.equal(user.body.userData.email, alice);
            assert.deepEqual(h.logs, []);
        });
    }
}

test('login rejects missing or invalid production origin configuration before account lookup', async t => {
    for (const APP_ORIGIN of [undefined, '', 'not a URL']) {
        const h = fixture(undefined, { NODE_ENV: 'production', APP_ORIGIN });
        const client = await httpClient(t, h.app());
        const response = await client.request('/login/', {
            method: 'POST', headers: { Origin: origin }, body: identity,
        });
        assert.equal(response.status, 403);
        assert.deepEqual(response.body, { message: 'invalid request origin' });
        assert.equal(response.headers.get('set-cookie'), null);
        assert.equal(h.db.stats.calls, 0);
        assert.deepEqual(h.logs, []);
    }
});
