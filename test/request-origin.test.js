const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const requireOrigin = require('../lib/request-origin');
const { alice, fixture, httpClient } = require('../test-support/fixture');

const origin = 'https://radar.example.com';
const localOrigin = 'http://localhost:3000';
const identity = { email: alice, password: 'local-origin-test-password' };

for (const ALLOW_ORIGIN_LOCAL of [undefined, 'false', 'true', 'TRUE', '1']) {
    for (const sourceHeader of ['Origin', 'Referer']) {
        test(`ALLOW_ORIGIN_LOCAL=${ALLOW_ORIGIN_LOCAL} controls local ${sourceHeader} for login, import and logout`, async t => {
            const passwdHash = await bcrypt.hash(identity.password, 4);
            const h = fixture({ users: [{ email: alice, passwdHash }] }, {
                NODE_ENV: 'production', APP_ORIGIN: origin, ALLOW_ORIGIN_LOCAL,
            });
            const client = await httpClient(t, h.app());
            const headersFor = value => ({
                [sourceHeader]: sourceHeader === 'Referer' ? `${value}/import.html?preview=1` : value,
                'X-Forwarded-Proto': 'https',
            });
            const localHeaders = headersFor(localOrigin);
            const appHeaders = headersFor(origin);
            const allowed = ALLOW_ORIGIN_LOCAL === 'true';
            const expectedStatus = allowed ? 200 : 403;

            const login = await client.request('/login/', { method: 'POST', headers: localHeaders, body: identity });
            assert.equal(login.status, expectedStatus);
            if (!allowed) {
                assert.equal(h.db.stats.calls, 0);
                assert.equal(login.headers.get('set-cookie'), null);
                assert.equal((await client.request('/login/', { method: 'POST', headers: appHeaders, body: identity })).status, 200);
            }
            assert.equal((await client.request('/import/tronclass', { method: 'POST', headers: localHeaders, body: { items: [] } })).status, expectedStatus);
            assert.equal((await client.request('/logout/', { method: 'POST', headers: localHeaders })).status, expectedStatus);
            assert.equal((await client.request('/user')).status, allowed ? 403 : 200);
            if (!allowed) {
                assert.equal((await client.request('/logout/', { method: 'POST', headers: appHeaders })).status, 200);
            }

            // APP_ORIGIN remains trusted whether or not localhost is enabled.
            assert.equal((await client.request('/login/', { method: 'POST', headers: appHeaders, body: identity })).status, 200);
            assert.equal((await client.request('/import/tronclass', { method: 'POST', headers: appHeaders, body: { items: [] } })).status, 200);
            assert.equal((await client.request('/logout/', { method: 'POST', headers: appHeaders })).status, 200);
            assert.deepEqual(h.logs, []);
        });
    }
}

test('enabling localhost keeps exact origin matching and rejects an invalid Origin despite a trusted Referer', async () => {
    const h = fixture(undefined, { APP_ORIGIN: origin, ALLOW_ORIGIN_LOCAL: 'true' });
    for (const headers of [
        {},
        { Origin: 'null', Referer: `${localOrigin}/login` },
        { Origin: 'https://attacker.example', Referer: `${localOrigin}/login` },
        { Origin: 'http://localhost:3000.attacker.example' },
        { Origin: `${localOrigin}/path` },
        { Origin: 'http://localhost:3001' },
        { Origin: 'https://localhost:3000' },
        { Origin: 'http://127.0.0.1:3000' },
        { Referer: 'http://user:password@localhost:3000/login' },
    ]) {
        for (const [name, route] of [['user', '/login/'], ['user', '/logout/'], ['import', '/tronclass']]) {
            const response = await h.request(name, 'post', route, {}, undefined, headers);
            assert.equal(response.statusCode, 403, `${route} ${JSON.stringify(headers)}`);
            assert.deepEqual(response.body, { message: 'invalid request origin' });
        }
    }
    assert.equal(h.db.stats.calls, 0);
});

test('an invalid APP_ORIGIN is never trusted when localhost is enabled', () => {
    for (const appOrigin of [undefined, '', 'not a URL', `${origin}/path`]) {
        const middleware = requireOrigin(appOrigin, true);
        for (const source of [localOrigin, origin, 'null']) {
            let accepted = false;
            const response = {
                status(code) { this.statusCode = code; return this; },
                json(body) { this.body = body; },
            };
            middleware({ headers: { origin: source } }, response, () => { accepted = true; });
            assert.equal(accepted, source === localOrigin);
            if (!accepted) assert.equal(response.statusCode, 403);
        }
    }
});
