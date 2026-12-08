const assert = require('node:assert/strict');
const test = require('node:test');
const SwaggerParser = require('@apidevtools/swagger-parser');
const { alice, fixture, httpClient } = require('../test-support/fixture');

const canonical = path => path.replace(/\/+/g, '/').replace(/\/$/, '') || '/';

test('OpenAPI validates, covers all implemented endpoints and uses the common ServerError response', async () => {
    const h = fixture();
    const docs = require('../docs');
    let specification;
    docs.stack.find(layer => layer.route?.path === '/openapi.json').route.stack[0].handle({}, {
        json(value) { specification = value; },
    });
    const api = await SwaggerParser.validate(specification);
    const documented = new Set();
    for (const [path, item] of Object.entries(api.paths)) {
        for (const method of ['get', 'post', 'patch', 'delete']) {
            if (!item[method]) continue;
            documented.add(`${method} ${canonical(path)}`);
            assert.deepEqual(item[method].responses['500'].content['application/json'].example, { message: 'ServerError' });
        }
    }
    const implemented = new Set();
    for (const [name, mount] of [['user', '/'], ['course', '/course'], ['task', '/task'], ['preference', '/prefer']]) {
        for (const layer of h.router(name).stack) {
            if (!layer.route) continue;
            for (const method of Object.keys(layer.route.methods)) implemented.add(`${method} ${canonical(`${mount}/${layer.route.path}`)}`);
        }
    }
    assert.equal(implemented.size, 14);
    assert.deepEqual(documented, implemented);
    assert.equal(api.components.securitySchemes.cookieAuth.name, 'session');
    assert.deepEqual(api.security, [{ cookieAuth: [] }]);
    for (const route of ['/signup/', '/login/', '/logout/']) {
        assert.deepEqual(Object.values(api.paths[route])[0].security, []);
    }
});

test('documentation and its JSON specification remain available when session storage fails', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app({ sessionError: new Error('session store unavailable') }));
    const page = await client.request('/docs/');
    assert.equal(page.status, 200);
    assert.match(page.text, /swagger-ui/);
    const spec = await client.request('/docs/openapi.json');
    assert.equal(spec.status, 200);
    assert.equal(spec.body.openapi, '3.0.3');
    assert.equal(h.db.stats.calls, 0);
    assert.equal(h.logs.length, 0);
    assert.equal(client.cookie(), '');
});

test('Swagger UI serves its referenced CSS, scripts and favicon assets', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    const page = await client.request('/docs/');
    const assets = [...page.text.matchAll(/(?:src|href)="([^"]+)"/g)]
        .map(match => new URL(match[1], `${client.base}/docs/`))
        .filter(url => url.origin === client.base && url.pathname.startsWith('/docs/'));
    assert.ok(assets.length >= 3);
    for (const asset of assets) {
        const res = await client.request(asset);
        assert.equal(res.status, 200, asset.pathname);
        assert.ok(res.text.length > 0, asset.pathname);
        if (asset.pathname.endsWith('.css')) assert.match(res.headers.get('content-type'), /text\/css/);
        if (asset.pathname.endsWith('.js')) assert.match(res.headers.get('content-type'), /javascript/);
        if (asset.pathname.endsWith('.png')) assert.match(res.headers.get('content-type'), /image\/png/);
    }
    assert.equal(h.db.stats.calls, 0);
});

test('documented signup, login and logout flow uses a real session cookie and invalidates the old session', async t => {
    const h = fixture();
    const client = await httpClient(t, h.app());
    assert.equal((await client.request('/user')).status, 403);
    const signup = await client.request('/signup/', { method: 'POST', body: { email: alice, password: 'example-password', name: 'Alice', preference: 3 } });
    assert.equal(signup.status, 200);
    assert.equal(signup.headers.get('set-cookie'), null);
    assert.equal((await client.request('/user')).status, 403);
    const login = await client.request('/login/', { method: 'POST', body: { email: alice, password: 'example-password' } });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie');
    assert.match(cookie, /^session=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.doesNotMatch(cookie, /; Secure/);
    const oldCookie = client.cookie();
    const user = await client.request('/user');
    assert.equal(user.status, 200);
    assert.equal(user.body.userData.email, alice);
    assert.equal(user.body.userData.passwdHash, undefined);
    const logout = await client.request('/logout/');
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie'), /^session=;/);
    assert.match(logout.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
    assert.equal((await client.request('/user')).status, 403);
    assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
    assert.equal(h.logs.length, 0);
});
