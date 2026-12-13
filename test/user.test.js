const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { alice, bob, fixture, loggedIn, ObjectId } = require('../test-support/fixture');

const signup = { email: alice, name: 'Alice', password: 'example-password', preference: 3 };
const originHeaders = { Origin: 'http://localhost:3000' };

test('signup trims profile fields, hashes the original password and does not authenticate the session', async () => {
    const h = fixture();
    const anonymous = {};
    const res = await h.request('user', 'post', '/signup/', {
        ...signup, email: ` ${alice} `, name: ' Alice ', password: ' padded password ', preference: ' 3 ',
    }, anonymous);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { message: 'success' });
    assert.deepEqual(anonymous, {});
    const user = h.db.rows('users')[0];
    assert.equal(user.email, alice);
    assert.equal(user.name, 'Alice');
    assert.equal(user.preference, 3);
    assert.equal(user.password, undefined);
    assert.match(user.passwdHash, /^\$2[ab]\$12\$/);
    assert.equal(await bcrypt.compare(' padded password ', user.passwdHash), true);
    assert.equal(await bcrypt.compare('padded password', user.passwdHash), false);
    assert.ok(Number.isFinite(user.createdAt.getTime()));
    assert.equal(user.updateAt, null);
});

test('signup rejects missing, blank and non-scalar fields before accessing the database', async () => {
    const h = fixture();
    for (const field of ['email', 'password', 'name', 'preference']) {
        for (const value of [undefined, null, '', '  ', {}, [], true]) {
            const res = await h.request('user', 'post', '/signup/', { ...signup, [field]: value }, {});
            assert.equal(res.statusCode, 400, `${field}: ${JSON.stringify(value)}`);
            assert.deepEqual(res.body, { message: `invalid ${field}` });
        }
    }
    assert.equal(h.db.stats.calls, 0);
});

test('signup rejects negative, fractional, over-seven, non-finite and unsafe countdowns', async () => {
    const h = fixture();
    for (const preference of [-1, 0.5, 8, '8', Number.MAX_SAFE_INTEGER, String(Number.MAX_SAFE_INTEGER), NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '-1', '1.5', 'Infinity', 'abc']) {
        const res = await h.request('user', 'post', '/signup/', { ...signup, preference }, {});
        assert.equal(res.statusCode, 400, String(preference));
        assert.deepEqual(res.body, { message: 'invalid preference' });
    }
    assert.equal(h.db.stats.calls, 0);
});

test('signup accepts 72 UTF-8 bytes and a zero countdown; rejects overlong ASCII and emoji passwords', async () => {
    const h = fixture();
    const password = '😀'.repeat(18);
    assert.equal(Buffer.byteLength(password), 72);
    assert.equal((await h.request('user', 'post', '/signup/', { ...signup, password, preference: 0 }, {})).statusCode, 200);
    const before = h.db.stats.calls;
    for (const password of ['a'.repeat(73), '😀'.repeat(19)]) {
        const res = await h.request('user', 'post', '/signup/', { ...signup, password }, {});
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.message, 'password must not exceed 72 UTF-8 bytes');
    }
    assert.equal(h.db.stats.calls, before);
    assert.equal(h.db.rows('users')[0].preference, 0);
});

test('signup rejects an existing email without inserting another user', async () => {
    const h = fixture({ users: [{ _id: new ObjectId(), email: alice }] });
    const res = await h.request('user', 'post', '/signup/', signup, {});
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { message: 'email already exists' });
    assert.equal(h.db.rows('users').length, 1);
});

test('concurrent signups handle a unique-index collision as 400', async () => {
    const h = fixture();
    const results = await Promise.all([
        h.request('user', 'post', '/signup/', signup, {}),
        h.request('user', 'post', '/signup/', { ...signup, password: 'different-password' }, {}),
    ]);
    assert.deepEqual(results.map(res => res.statusCode).sort(), [200, 400]);
    assert.equal(h.db.rows('users').length, 1);
    assert.equal(h.logs.length, 0);
});

for (const route of ['/signup/', '/login/']) {
    test(`${route} rejects a session that is already logged in`, async () => {
        const h = fixture();
        const res = await h.request('user', 'post', route, signup, undefined, originHeaders);
        assert.equal(res.statusCode, 401);
        assert.equal(h.db.stats.calls, 0);
    });
}

test('login validates fields and password byte length before accessing data', async () => {
    const h = fixture();
    for (const field of ['email', 'password']) {
        for (const value of [undefined, null, '', '  ', {}, [], true, 12]) {
            const res = await h.request('user', 'post', '/login/', { ...signup, [field]: value }, {}, originHeaders);
            assert.equal(res.statusCode, 400);
            assert.equal(res.body.message, `invalid ${field}`);
        }
    }
    for (const password of ['a'.repeat(73), '😀'.repeat(19)]) {
        assert.equal((await h.request('user', 'post', '/login/', { ...signup, password }, {}, originHeaders)).statusCode, 400);
    }
    assert.equal(h.db.stats.calls, 0);
});

test('login handles unknown users, incorrect passwords and successful authentication', async () => {
    const passwdHash = await bcrypt.hash(' padded password ', 4);
    const h = fixture({ users: [{ _id: new ObjectId(), email: alice, passwdHash }] });
    const anonymous = {};
    const unknownUser = await h.request('user', 'post', '/login/', { email: bob, password: 'wrong' }, anonymous, originHeaders);
    const wrongPassword = await h.request('user', 'post', '/login/', { email: alice, password: 'padded password' }, anonymous, originHeaders);
    for (const failure of [unknownUser, wrongPassword]) {
        assert.equal(failure.statusCode, 403);
        assert.deepEqual(failure.body, { message: 'login failed' });
    }
    assert.deepEqual(anonymous, {});
    let regenerated = false, saved = false;
    anonymous.regenerate = callback => setImmediate(() => {
        assert.equal(anonymous.isLogin, undefined);
        assert.equal(anonymous.userId, undefined);
        regenerated = true;
        callback();
    });
    anonymous.save = callback => setImmediate(() => {
        assert.equal(regenerated, true, 'login must wait for session regeneration');
        assert.equal(anonymous.isLogin, true);
        assert.equal(anonymous.userId, alice);
        saved = true;
        callback();
    });
    const res = await h.request('user', 'post', '/login/', { email: ` ${alice} `, password: ' padded password ' }, anonymous, originHeaders);
    assert.equal(res.statusCode, 200);
    assert.equal(saved, true, 'login must wait for the session save callback');
    assert.deepEqual(anonymous, { ...loggedIn(alice), regenerate: anonymous.regenerate, save: anonymous.save });
});

test('user lookup selects the session owner and excludes password hashes and internal fields', async () => {
    const createdAt = new Date('2026-12-01T00:00:00Z');
    const h = fixture({ users: [
        { _id: new ObjectId(), email: bob, name: 'Bob' },
        { _id: new ObjectId(), email: alice, name: 'Alice', preference: 3, passwdHash: 'private-hash', privateNote: 'secret', createdAt, updateAt: null },
    ] });
    const res = await h.request('user', 'get', '/user');
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.userData, { email: alice, name: 'Alice', preference: 3, createdAt: createdAt.toISOString(), updateAt: null });
    assert.equal((await h.request('user', 'get', '/user', undefined, loggedIn('missing@example.com'))).body.userData, null);
});

for (const NODE_ENV of ['development', 'production']) {
    test(`logout destroys the session and clears the matching cookie in ${NODE_ENV}`, async () => {
        const h = fixture(undefined, { NODE_ENV });
        let destroyed = 0;
        const res = await h.request('user', 'post', '/logout/', undefined,
            { destroy(callback) { destroyed++; callback(); } }, { Origin: 'http://localhost:3000' });
        assert.equal(destroyed, 1);
        assert.deepEqual(res.body, { message: 'logout success' });
        assert.deepEqual(res.cookie, { name: 'session', options: { path: '/', httpOnly: true, secure: NODE_ENV === 'production', sameSite: 'lax' } });
    });
}
