const assert = require('node:assert/strict');
const test = require('node:test');
const SwaggerParser = require('@apidevtools/swagger-parser');
const { alice, bob, fixture, httpClient, loggedIn, ObjectId } = require('../test-support/fixture');

const canonical = path => path.replace(/\/+/g, '/').replace(/\/$/, '') || '/';

let apiPromise;
function definition() {
    if (!apiPromise) {
        let specification;
        require('../docs').stack.find(layer => layer.route?.path === '/openapi.json').route.stack[0].handle({}, {
            json(value) { specification = JSON.parse(JSON.stringify(value)); },
        });
        apiPromise = SwaggerParser.validate(specification);
    }
    return apiPromise;
}

test('OpenAPI validates, covers all implemented endpoints and documents sanitized server errors', async () => {
    const h = fixture();
    const api = await definition();
    const documented = new Set();
    for (const [path, item] of Object.entries(api.paths)) {
        for (const method of ['get', 'post', 'patch', 'delete']) {
            if (!item[method]) continue;
            documented.add(`${method} ${canonical(path)}`);
            const serverError = item[method].responses['500'].content['application/json'].example;
            if (path === '/import/tronclass') {
                assert.deepEqual(serverError, { error: 'IMPORT_FAILED', message: 'ServerError', partialImportPossible: true });
            } else {
                assert.deepEqual(serverError, { message: 'ServerError' });
            }
        }
    }
    const implemented = new Set();
    for (const [name, mount] of [['user', '/'], ['course', '/course'], ['task', '/task'], ['preference', '/prefer'], ['import', '/import']]) {
        for (const layer of h.router(name).stack) {
            if (!layer.route) continue;
            for (const method of Object.keys(layer.route.methods)) implemented.add(`${method} ${canonical(`${mount}/${layer.route.path}`)}`);
        }
    }
    assert.equal(implemented.size, 15);
    assert.deepEqual(documented, implemented);
    assert.equal(api.components.securitySchemes.cookieAuth.name, 'session');
    assert.deepEqual(api.security, [{ cookieAuth: [] }]);
    for (const route of ['/signup/', '/login/', '/logout/']) {
        assert.deepEqual(Object.values(api.paths[route])[0].security, []);
    }
});

test('every response has a description and body endpoints document supported formats and parser errors', async () => {
    const api = await definition();
    let bodies = 0;
    for (const item of Object.values(api.paths)) {
        for (const operation of Object.values(item)) {
            for (const response of Object.values(operation.responses)) assert.ok(response.description.trim().length > 0);
            if (!operation.requestBody) continue;
            bodies++;
            assert.equal(operation.requestBody.required, true);
            const content = operation.requestBody.content;
            if (operation.operationId === 'importTronclass') {
                assert.deepEqual(Object.keys(content), ['application/json']);
                for (const status of ['400', '413', '415']) assert.ok(operation.responses[status].content['application/json']);
                continue;
            }
            assert.deepEqual(content['application/json'].schema, content['application/x-www-form-urlencoded'].schema);
            for (const status of ['400', '413', '415']) assert.equal(operation.responses[status].content['text/html'].schema.type, 'string');
        }
    }
    assert.equal(bodies, 11);
});

test('documented validation and authorization error examples match actual route responses', async () => {
    const api = await definition();
    const course = new ObjectId(), foreign = new ObjectId(), task = new ObjectId();
    const h = fixture({ users: [{ email: alice }], courses: [{ _id: course, owner: alice }, { _id: foreign, owner: bob }], tasks: [{ _id: task, course_id: course, owner: alice }] });
    const signup = { email: alice, password: 'password', name: 'Alice', preference: 3 };
    const taskInput = { title: 'Task', endTime: '2026-12-14T23:59:00+08:00', course_id: String(course), type: 'homework' };
    const patch = { task_id: String(task) };
    const cases = [
        ['user', 'post', '/signup/', { ...signup, email: '' }, 400, {}],
        ['user', 'post', '/signup/', { ...signup, password: '' }, 400, {}],
        ['user', 'post', '/signup/', { ...signup, password: 'a'.repeat(73) }, 400, {}],
        ['user', 'post', '/signup/', { ...signup, password: '😀'.repeat(19) }, 400, {}],
        ['user', 'post', '/signup/', { ...signup, name: '' }, 400, {}],
        ['user', 'post', '/signup/', { ...signup, preference: -1 }, 400, {}],
        ['user', 'post', '/signup/', signup, 400, {}],
        ['user', 'post', '/signup/', signup, 401, loggedIn(alice)],
        ['user', 'post', '/login/', { email: '', password: 'password' }, 400, {}],
        ['user', 'post', '/login/', { email: alice, password: '' }, 400, {}],
        ['user', 'post', '/login/', { email: alice, password: 'a'.repeat(73) }, 400, {}],
        ['user', 'post', '/login/', { email: alice, password: '😀'.repeat(19) }, 400, {}],
        ['user', 'post', '/login/', { email: bob, password: 'password' }, 403, {}],
        ['user', 'post', '/login/', signup, 401, loggedIn(alice)],
        ['user', 'post', '/login/', signup, 403, {}, { Origin: 'https://attacker.example' }],
        ['user', 'get', '/user', undefined, 403, {}],
        ['course', 'post', '/new/', { course_name: '' }, 400],
        ['course', 'post', '/new/', { course_name: 'Course' }, 409],
        ['course', 'patch', '/', { course_id: 'bad', course_name: 'Course' }, 400],
        ['course', 'patch', '/', { course_id: String(course), course_name: '' }, 400],
        ['course', 'delete', '/', { course_id: 'bad' }, 400],
        ['course', 'delete', '/', { course_id: String(foreign) }, 404],
        ['task', 'post', '/add', { ...taskInput, title: '' }, 400],
        ['task', 'post', '/add', { ...taskInput, endTime: '2026-02-30T12:00:00Z' }, 400],
        ['task', 'post', '/add', { ...taskInput, endTime: '2026-12-14T23:59:00' }, 400],
        ['task', 'post', '/add', { ...taskInput, course_id: 'bad' }, 400],
        ['task', 'post', '/add', { ...taskInput, course_id: String(foreign) }, 400],
        ['task', 'post', '/add', { ...taskInput, description: {} }, 400],
        ['task', 'post', '/add', { ...taskInput, type: '' }, 400],
        ['task', 'post', '/add', { ...taskInput, type: 'quiz' }, 400],
        ['task', 'patch', '/', { task_id: 'bad', title: 'Title' }, 400],
        ['task', 'patch', '/', { ...patch, title: '' }, 400],
        ['task', 'patch', '/', { ...patch, endTime: '2026-02-30T12:00:00Z' }, 400],
        ['task', 'patch', '/', { ...patch, course_id: 'bad' }, 400],
        ['task', 'patch', '/', { ...patch, course_id: String(foreign) }, 400],
        ['task', 'patch', '/', { ...patch, description: {} }, 400],
        ['task', 'patch', '/', { ...patch, type: '' }, 400],
        ['task', 'patch', '/', { ...patch, type: 'quiz' }, 400],
        ['task', 'patch', '/', patch, 400],
        ['task', 'delete', '/', { task_id: 'bad' }, 400],
        ['task', 'delete', '/', { task_id: String(new ObjectId()) }, 404],
        ['preference', 'post', '/countdown/', { new_countdown: -1, expected_user_email: alice }, 400],
        ['preference', 'post', '/countdown/', { new_countdown: 5 }, 409],
        ['preference', 'post', '/name/', { new_name: '' }, 400],
        ['preference', 'post', '/name/', { new_name: 'Other name' }, 409],
        ['preference', 'post', '/name/', { new_name: 'Name', expected_user_email: 'missing@example.com'}, 404, loggedIn('missing@example.com')],
    ];
    const mounts = { user: '', course: '/course', task: '/task', preference: '/prefer' };
    for (const [name, method, route, body, status, session, headers = { Origin: 'http://localhost:3000' }] of cases) {
        const operation = Object.entries(api.paths).find(([path]) => canonical(path) === canonical(`${mounts[name]}${route}`))[1][method];
        const response = await h.request(name, method, route, body, session, headers);
        assert.equal(response.statusCode, status, `${name} ${method} ${route}`);
        const content = operation.responses[status].content['application/json'];
        const examples = [content.example, ...Object.values(content.examples ?? {}).map(example => example.value)].filter(Boolean);
        assert.ok(examples.some(example => example.message === response.body.message), `undocumented message: ${response.body.message}`);
    }
});

test('task input schemas describe trimmed IDs/types and strict timestamps accepted by the route', async () => {
    const api = await definition();
    const schemas = api.components.schemas;
    const course = new ObjectId();
    const h = fixture({ courses: [{ _id: course, owner: alice }] });
    const input = { title: 'Task', endTime: ' 2026-12-14T23:59:00.123+08:00 ', course_id: ` ${course} `, type: ' test ', description: null };
    assert.ok(new RegExp(schemas.DeadlineInput.pattern).test(input.endTime));
    assert.ok(new RegExp(schemas.TrimmedObjectIdInput.pattern).test(input.course_id));
    assert.ok(new RegExp(schemas.TaskTypeInput.pattern).test(input.type));
    assert.equal(new RegExp(schemas.ObjectId.pattern).test(input.course_id), false);
    assert.equal(schemas.TaskFields.properties.description.nullable, true);
    assert.equal((await h.request('task', 'post', '/add', input)).statusCode, 200);
    assert.equal(h.db.rows('tasks')[0].type, 'test');
    assert.equal(h.db.rows('tasks')[0].description, '');
    assert.equal(h.db.rows('tasks')[0].endTime.toISOString(), '2026-12-14T15:59:00.123Z');
    for (const value of ['1', '2026-12-14T23:59:00', '2026-12-14T24:00:00Z', '2026-12-14T23:59:00.1234Z']) {
        assert.equal(new RegExp(schemas.DeadlineInput.pattern).test(value), false, value);
        assert.equal((await h.request('task', 'post', '/add', { ...input, endTime: value })).statusCode, 400);
    }
    for (const path of ['/signup/', '/login/']) {
        const password = api.paths[path].post.requestBody.content['application/json'].schema.properties.password;
        assert.equal(password.maxLength, 72);
        assert.match(password.description, /72 bytes/);
    }
});

test('account schemas match the email rule and the seven-day reminder limit', async () => {
    const api = await definition();
    const { isValidEmail } = require('../public/javascripts/account-validation');
    const { schemas } = api.components;
    assert.equal(schemas.CountdownInput.oneOf[0].maximum, 7);
    assert.equal(schemas.User.properties.preference.maximum, 7);
    const pattern = new RegExp(schemas.EmailInput.pattern);
    for (const email of ['student@example.com', 'First.Last+tag@sub.example.edu.tw', 'bad', 'a@b', 'a@b..com', 'a@-b.com']) {
        assert.equal(pattern.test(' ' + email + ' '), isValidEmail(email), email);
    }
});

test('the documented user response permits null when a session refers to a missing user', async () => {
    const api = await definition();
    const response = api.paths['/user'].get.responses['200'].content['application/json'];
    assert.equal(response.schema.properties.userData.nullable, true);
    assert.equal(api.components.schemas.User.nullable, true);
    assert.ok(response.schema.required.includes('userData'));
    const actual = await fixture().request('user', 'get', '/user');
    assert.equal(actual.statusCode, 200);
    assert.deepEqual(actual.body, response.examples.missing.value);
});

test('declared HTML parser errors match HTTP 400, 413 and 415 responses', async t => {
    const api = await definition();
    const h = fixture();
    const client = await httpClient(t, h.app());
    for (const [status, headers, body] of [
        [400, { 'Content-Type': 'application/json' }, '{'],
        [413, { 'Content-Type': 'application/json' }, JSON.stringify({ name: 'x'.repeat(110 * 1024) })],
        [415, { 'Content-Type': 'application/json; charset=iso-8859-1' }, '{}'],
    ]) {
        const res = await fetch(`${client.base}/signup/`, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) });
        assert.equal(res.status, status);
        assert.match(res.headers.get('content-type'), /text\/html/);
        assert.equal(api.paths['/signup/'].post.responses[status].content['text/html'].schema.type, 'string');
        await res.text();
    }
    assert.equal(h.db.stats.calls, 0);
});

test('documented preference examples work as JSON and form data after signup and login', async t => {
    const api = await definition();
    const h = fixture();
    const client = await httpClient(t, h.app());
    const countdownForm = api.paths['/prefer/countdown/'].post.requestBody.content['application/x-www-form-urlencoded'];
    const identity = { email: countdownForm.example.expected_user_email, password: 'form-password' };
    const signup = await fetch(`${client.base}/signup/`, { method: 'POST', body: new URLSearchParams({ ...identity, name: ' Form User ', preference: '0' }), signal: AbortSignal.timeout(5000) });
    assert.equal(signup.status, 200);
    await signup.text();
    assert.equal(h.db.rows('users')[0].name, 'Form User');
    assert.equal(h.db.rows('users')[0].preference, 0);
    const login = await fetch(`${client.base}/login/`, { method: 'POST', headers: { Origin: 'http://localhost:3000' }, body: new URLSearchParams(identity), signal: AbortSignal.timeout(5000) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    await login.text();

    for (const path of ['/prefer/countdown/', '/prefer/name/']) {
        const operation = api.paths[path].post;
        for (const [mediaType, { schema, example }] of Object.entries(operation.requestBody.content)) {
            assert.ok(schema.required.includes('expected_user_email'), `${path} ${mediaType}`);
            const body = mediaType === 'application/json' ? JSON.stringify(example) : new URLSearchParams(example);
            const response = await fetch(`${client.base}${path}`, {
                method: 'POST',
                headers: { Cookie: cookie, 'Content-Type': mediaType },
                body,
                signal: AbortSignal.timeout(5000),
            });
            assert.equal(response.status, 200, `${path} ${mediaType}`);
            assert.deepEqual(await response.json(), operation.responses['200'].content['application/json'].example);
            const user = h.db.rows('users')[0];
            if (path === '/prefer/countdown/') {
                assert.equal(user.preference, Number(example.new_countdown));
            } else {
                assert.equal(user.name, example.new_name.trim());
            }
        }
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
    const login = await client.request('/login/', { method: 'POST', headers: { Origin: 'http://localhost:3000' }, body: { email: alice, password: 'example-password' } });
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
    const logout = await client.request('/logout/', { method: 'POST', headers: { Origin: 'http://localhost:3000' } });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie'), /^session=;/);
    assert.match(logout.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
    assert.equal((await client.request('/user')).status, 403);
    assert.equal((await client.request('/user', { headers: { Cookie: oldCookie } })).status, 403);
    assert.equal(h.logs.length, 0);
});
