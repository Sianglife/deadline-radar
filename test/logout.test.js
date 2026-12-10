const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const session = require('express-session');
const { alice, fixture, httpClient } = require('../test-support/fixture');

const origin = 'https://radar.example.com';

async function loggedInClient(t) {
    const identity = { email: alice, password: 'logout-test-password' };
    const passwdHash = await bcrypt.hash(identity.password, 4);
    const h = fixture({ users: [{ email: alice, passwdHash }] }, { APP_ORIGIN: origin });
    const store = new session.MemoryStore();
    const destroy = t.mock.method(store, 'destroy');
    const client = await httpClient(t, h.app({ sessionStore: store }));
    assert.equal((await client.request('/login/', { method: 'POST', headers: { Origin: origin }, body: identity })).status, 200);
    // Login now destroys the pre-authentication session as part of regeneration.
    destroy.mock.resetCalls();
    return { h, client, destroy };
}

test('GET and HEAD logout return 404 and leave the authenticated session intact', async t => {
    const { h, client, destroy } = await loggedInClient(t);
    for (const path of ['/logout', '/logout/']) {
        for (const method of ['GET', 'HEAD']) {
            const res = await client.request(path, { method, headers: { 'Sec-Fetch-Site': 'cross-site' } });
            assert.equal(res.status, 404);
            assert.equal(res.headers.get('set-cookie'), null);
        }
    }
    assert.equal(destroy.mock.callCount(), 0);
    assert.equal((await client.request('/user')).status, 200);
    assert.deepEqual(h.logs, []);
});

test('POST logout rejects untrusted or missing sources without destroying the session', async t => {
    const { h, client, destroy } = await loggedInClient(t);
    for (const headers of [
        {},
        { Origin: 'https://attacker.example' },
        { Origin: 'null', Referer: `${origin}/` },
        { Origin: 'invalid', Referer: `${origin}/` },
        { Origin: 'https://attacker.example', Referer: `${origin}/` },
        { Origin: `${origin}.attacker.example` },
        { Origin: `${origin}/path` },
        { Origin: 'https://radar.example.com:444' },
        { Origin: 'http://radar.example.com' },
        { Referer: 'https://attacker.example/page' },
        { Referer: `blob:${origin}/document` },
        { Referer: 'https://user:password@radar.example.com/page' },
        { Referer: 'not a URL' },
        { Origin: 'https://attacker.example', Host: 'attacker.example', 'X-Forwarded-Host': 'attacker.example' },
    ]) {
        const res = await client.request('/logout/', { method: 'POST', headers });
        assert.equal(res.status, 403, JSON.stringify(headers));
        assert.deepEqual(res.body, { message: 'invalid request origin' });
        assert.equal(res.headers.get('set-cookie'), null);
        assert.equal(destroy.mock.callCount(), 0);
        assert.equal((await client.request('/user')).status, 200);
    }
    assert.deepEqual(h.logs, []);
});

for (const headers of [{ Origin: origin }, { Referer: `${origin}/docs/?page=logout` }]) {
    test(`POST logout accepts ${Object.keys(headers)[0]} and invalidates the old cookie`, async t => {
        const { h, client, destroy } = await loggedInClient(t);
        const oldCookie = client.cookie();
        const res = await client.request('/logout/', { method: 'POST', headers });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { message: 'logout success' });
        assert.match(res.headers.get('set-cookie'), /^session=;/);
        assert.equal(destroy.mock.callCount(), 1);
        assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
        assert.deepEqual(h.logs, []);
    });
}

test('local development defaults to localhost:3000 and permits an anonymous POST logout', async t => {
    const h = fixture(undefined, { APP_ORIGIN: undefined, NODE_ENV: 'development' });
    const client = await httpClient(t, h.app());
    const res = await client.request('/logout/', { method: 'POST', headers: { Origin: 'http://localhost:3000' } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { message: 'logout success' });
    assert.equal((await client.request('/user')).status, 403);
    assert.deepEqual(h.logs, []);
});

test('POST logout rejects missing or invalid production origin configuration', async t => {
    for (const APP_ORIGIN of [undefined, '', 'null', 'file:///tmp', `${origin}/path`, 'not a URL']) {
        const h = fixture(undefined, { NODE_ENV: 'production', APP_ORIGIN });
        const store = new session.MemoryStore();
        const destroy = t.mock.method(store, 'destroy');
        const client = await httpClient(t, h.app({ sessionStore: store }));
        const res = await client.request('/logout/', { method: 'POST', headers: { Origin: origin } });
        assert.equal(res.status, 403, String(APP_ORIGIN));
        assert.deepEqual(res.body, { message: 'invalid request origin' });
        assert.equal(destroy.mock.callCount(), 0);
    }
});
