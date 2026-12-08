const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const express = require('express');

const id = '507f1f77bcf86cd799439011';
const taskFields = { title: 'Task', endTime: '2026-12-31T12:00:00Z', course_id: id, type: 'homework' };
const signupFields = { email: 'alice@example.com', password: 'example-password', name: 'Alice', preference: 3 };
const session = { isLogin: true, userId: 'alice@example.com' };

function load(relative, mocks, logs) {
    const filename = path.resolve(__dirname, '..', relative);
    const localRequire = createRequire(filename);
    const context = {
        module: { exports: {} },
        require: name => Object.hasOwn(mocks, name) ? mocks[name] : localRequire(name),
        console: { error: (...args) => logs.push(args) },
        Buffer,
        process: { env: {} },
        __dirname: path.dirname(filename),
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    return context.module.exports;
}

function response() {
    return {
        statusCode: 200,
        headersSent: false,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = JSON.parse(JSON.stringify(body)); return this; },
        sendFile(filename) { this.filename = filename; return this; },
    };
}

async function invoke(router, method, routePath, body, requestSession = session) {
    const route = router.stack.find(layer => layer.route?.path === routePath && layer.route.methods[method]);
    const res = response();
    await route.route.stack.at(-1).handle({ body, session: requestSession }, res);
    return res;
}

const cases = [
    ['user', 'post', '/signup/', signupFields],
    ['user', 'post', '/login/', { email: signupFields.email, password: signupFields.password }],
    ['user', 'get', '/logout/', {}],
    ['user', 'get', '/user', {}],
    ['task', 'get', '/', {}],
    ['task', 'post', '/add', taskFields],
    ['task', 'delete', '/', { task_id: id }],
    ['task', 'patch', '/', { task_id: id, title: 'Updated' }],
    ['course', 'get', '/', {}],
    ['course', 'post', '/new/', { course_name: 'Course' }],
    ['course', 'delete', '/', { course_id: id }],
    ['course', 'patch', '/', { course_id: id, course_name: 'Updated' }],
    ['preference', 'post', '/countdown/', { new_countdown: 3 }],
    ['preference', 'post', '/name/', { new_name: 'Alice' }],
];

for (const [file, method, routePath, body] of cases) {
    test(`${file} ${method.toUpperCase()} ${routePath}: log the error and return only ServerError`, async () => {
        const error = new Error('private database hostname / index details');
        const logs = [];
        const router = load(`routes/${file}.js`, {
            '../lib/db': { client: { db() { throw error; } }, mongo_db_name: 'isolated-test' },
        }, logs);
        const requestSession = routePath === '/signup/' || routePath === '/login/' ? {}
            : routePath === '/logout/' ? { destroy: callback => callback(error) } : session;
        const res = await invoke(router, method, routePath, body, requestSession);
        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, { message: 'ServerError' });
        assert.deepEqual(logs, [[error]]);
    });
}

test('duplicate email remains a 400 response without logging a server error', async () => {
    const logs = [];
    const error = Object.assign(new Error('duplicate email'), { code: 11000 });
    const router = load('routes/user.js', {
        '../lib/db': { client: { db() { throw error; } }, mongo_db_name: 'isolated-test' },
    }, logs);
    const res = await invoke(router, 'post', '/signup/', signupFields, {});
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { message: 'email already exists' });
    assert.equal(logs.length, 0);
});

test('missing course remains a 404 response without logging a server error', async () => {
    const logs = [];
    const router = load('routes/course.js', {
        '../lib/db': {
            mongo_db_name: 'isolated-test',
            client: {
                db: () => ({ collection: () => ({ deleteOne: async () => ({ deletedCount: 0 }) }) }),
                withSession: callback => callback({ withTransaction: operation => operation() }),
            },
        },
    }, logs);
    const res = await invoke(router, 'delete', '/', { course_id: id });
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, { message: 'course not found' });
    assert.equal(logs.length, 0);
});

function loadErrorHandler(logs) {
    const router = express.Router();
    const app = load('app.js', {
        dotenv: { config() {} },
        'express-session': () => (_req, _res, next) => next(),
        'connect-mongodb-session': () => class Store {},
        './routes/task': router,
        './routes/user': router,
        './routes/preference': router,
        './routes/course': router,
        './docs': router,
    }, logs);
    return app._router.stack.at(-1).handle;
}

for (const status of [undefined, 500]) {
    test(`shared handler sanitizes ${status ?? 'unspecified'} server errors`, () => {
        const logs = [];
        const handler = loadErrorHandler(logs);
        const error = new Error('private middleware failure');
        if (status !== undefined) error.status = status;
        const res = response();
        handler(error, {}, res, () => assert.fail('error should be handled'));
        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, { message: 'ServerError' });
        assert.deepEqual(logs, [[error]]);
    });
}

test('shared handler logs errors after headers are sent and delegates without writing a response', () => {
    const logs = [];
    const handler = loadErrorHandler(logs);
    const error = new Error('response already started');
    const res = response();
    res.headersSent = true;
    let forwarded;
    handler(error, {}, res, nextError => { forwarded = nextError; });
    assert.equal(forwarded, error);
    assert.equal(res.body, undefined);
    assert.deepEqual(logs, [[error]]);
});

test('shared handler preserves the existing 404 response without logging a server error', () => {
    const logs = [];
    const handler = loadErrorHandler(logs);
    const res = response();
    handler(Object.assign(new Error('Not found'), { status: 404 }), {}, res);
    assert.equal(res.statusCode, 404);
    assert.equal(path.basename(res.filename), '404.html');
    assert.equal(logs.length, 0);
});

test('OpenAPI validates and documents the same ServerError response for all 14 endpoints', async () => {
    const docs = require('../docs');
    let spec;
    docs.stack.find(layer => layer.route?.path === '/openapi.json').route.stack[0].handle({}, {
        json(value) { spec = value; },
    });
    const api = await require('@apidevtools/swagger-parser').validate(spec);
    let count = 0;
    for (const item of Object.values(api.paths)) {
        for (const operation of Object.values(item)) {
            const error = operation.responses?.['500'];
            if (!error) continue;
            assert.deepEqual(error.content['application/json'].example, { message: 'ServerError' });
            count++;
        }
    }
    assert.equal(count, 14);
});
