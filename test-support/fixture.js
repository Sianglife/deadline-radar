const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const vm = require('node:vm');
const session = require('express-session');
const { ObjectId } = require('mongodb');

const alice = 'alice@example.com';
const bob = 'bob@example.com';
const loggedIn = email => ({ isLogin: true, userId: email });
const same = (a, b) => a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a === b;
const matches = (row, query) => Object.entries(query).every(([key, value]) => same(row[key], value));
const clone = data => Object.fromEntries(Object.entries(data).map(([name, rows]) => [name, rows.map(row => ({ ...row }))]));

function project(row, projection) {
    if (!row) return null;
    if (!projection) return { ...row };
    const inclusive = Object.values(projection).includes(1);
    return Object.fromEntries(Object.entries(row).filter(([key]) => inclusive
        ? projection[key] === 1 || (key === '_id' && projection._id !== 0)
        : projection[key] !== 0));
}

function memoryDatabase(seed = {}) {
    let data = clone({ users: [], courses: [], tasks: [], ...seed });
    const failures = [], hooks = [];
    const indexes = [];
    const stats = { calls: 0, sessions: 0, ended: 0, commits: 0, aborts: 0 };
    async function command(name, operation) {
        stats.calls++;
        const hook = hooks.findIndex(item => item.name === name && item.operation === operation);
        if (hook !== -1) await hooks.splice(hook, 1)[0].callback();
        const failed = failures.findIndex(item => item.name === name && item.operation === operation);
        if (failed !== -1) throw failures.splice(failed, 1)[0].error;
    }
    const target = options => options?.session ? options.session.data : data;
    const client = {
        db(name) {
            assert.equal(name, 'isolated-test');
            return {
                collection(name) {
                    assert.ok(Object.hasOwn(data, name));
                    return {
                        async createIndex(keys, options) {
                            await command(name, 'createIndex');
                            indexes.push({ name, keys, options });
                        },
                        async findOne(query, options) {
                            await command(name, 'findOne');
                            return project(target(options)[name].find(row => matches(row, query)), options?.projection);
                        },
                        find(query, options) {
                            return { async toArray() {
                                await command(name, 'find');
                                return target(options)[name].filter(row => matches(row, query)).map(row => project(row, options?.projection));
                            } };
                        },
                        async insertOne(row, options) {
                            await command(name, 'insertOne');
                            const rows = target(options)[name];
                            if (name === 'users' && rows.some(user => user.email === row.email)) {
                                throw Object.assign(new Error('duplicate email'), { code: 11000 });
                            }
                            const _id = row._id ?? new ObjectId();
                            rows.push({ ...row, _id });
                            return { insertedId: _id };
                        },
                        async updateOne(query, update, options) {
                            await command(name, 'updateOne');
                            const rows = target(options)[name];
                            let row = rows.find(row => matches(row, query));
                            const inserting = !row && options?.upsert;
                            if (!row && !inserting) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
                            if (inserting) {
                                row = { ...query, ...update.$setOnInsert, _id: new ObjectId() };
                                rows.push(row);
                            }
                            Object.assign(row, update.$set);
                            for (const [field, increment] of Object.entries(update.$inc ?? {})) {
                                row[field] = (row[field] ?? 0) + increment;
                            }
                            return { matchedCount: inserting ? 0 : 1, modifiedCount: inserting ? 0 : 1, upsertedCount: inserting ? 1 : 0, upsertedId: inserting ? row._id : null };
                        },
                        async deleteOne(query, options) {
                            await command(name, 'deleteOne');
                            const rows = target(options)[name];
                            const index = rows.findIndex(row => matches(row, query));
                            if (index === -1) return { deletedCount: 0 };
                            rows.splice(index, 1);
                            return { deletedCount: 1 };
                        },
                        async deleteMany(query, options) {
                            await command(name, 'deleteMany');
                            const store = target(options);
                            const before = store[name].length;
                            store[name] = store[name].filter(row => !matches(row, query));
                            return { deletedCount: before - store[name].length };
                        },
                    };
                },
            };
        },
        async withSession(callback) {
            stats.sessions++;
            const session = {
                data: null,
                async withTransaction(operation) {
                    session.data = clone(data);
                    try {
                        const result = await operation(session);
                        await command('transaction', 'commit');
                        data = session.data;
                        stats.commits++;
                        return result;
                    } catch (error) {
                        stats.aborts++;
                        throw error;
                    } finally {
                        session.data = null;
                    }
                },
            };
            try { return await callback(session); }
            finally { stats.ended++; }
        },
    };
    return {
        client, stats, indexes,
        rows: name => data[name],
        snapshot: () => clone(data),
        failNext: (name, operation, error = new Error('simulated database failure')) => failures.push({ name, operation, error }),
        beforeNext: (name, operation, callback) => hooks.push({ name, operation, callback }),
    };
}

function fixture(seed, env = {}, database) {
    const db = memoryDatabase(seed);
    const connection = database ?? { client: db.client, mongo_db_name: 'isolated-test' };
    const logs = [], routers = new Map();
    function load(relative, mocks) {
        const filename = path.resolve(__dirname, '..', relative);
        const localRequire = createRequire(filename);
        const context = {
            module: { exports: {} },
            require: name => Object.hasOwn(mocks, name) ? mocks[name] : localRequire(name),
            console: { error: (...args) => logs.push(args) },
            process: { env: { MONGO_URI: 'mongodb://isolated-test', SESSION_SECRET: 'isolated-test-secret', APP_ORIGIN: 'http://localhost:3000', ...env } },
            Buffer,
            __dirname: path.dirname(filename),
        };
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
        return context.module.exports;
    }
    function router(name) {
        if (!routers.has(name)) routers.set(name, load(`routes/${name}.js`, {
            '../lib/db': connection,
        }));
        return routers.get(name);
    }
    function app({ sessionError, sessionStore = new session.MemoryStore() } = {}) {
        return load('app.js', {
            dotenv: { config() {} },
            morgan: () => (_req, _res, next) => next(),
            'express-session': sessionError ? () => (_req, _res, next) => next(sessionError) : session,
            './lib/session-store': { store: sessionStore },
            './routes/user': router('user'),
            './routes/course': router('course'),
            './routes/task': router('task'),
            './routes/preference': router('preference'),
            './routes/import': router('import'),
        });
    }
    async function request(name, method, routePath, body, requestSession = loggedIn(alice), headers = {}) {
        const route = router(name).stack.find(layer => layer.route?.path === routePath && layer.route.methods[method]);
        assert.ok(route, `${name} ${method} ${routePath} exists`);
        const res = {
            statusCode: 200, headersSent: false,
            status(code) { this.statusCode = code; return this; },
            json(value) { this.body = JSON.parse(JSON.stringify(value)); this.headersSent = true; return this; },
            clearCookie(name, options) { this.cookie = { name, options: JSON.parse(JSON.stringify(options)) }; return this; },
        };
        for (const layer of route.route.stack) {
            let next = false;
            await layer.handle({
                body, session: requestSession,
                headers: Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])),
            }, res, () => { next = true; });
            if (!next) break;
        }
        return res;
    }
    return { db, logs, router, app, request };
}

async function httpClient(t, app) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
    }));
    const base = `http://127.0.0.1:${server.address().port}`;
    let cookie = '';
    return {
        base,
        cookie: () => cookie,
        async request(route, { body, headers = {}, ...options } = {}) {
            const response = await fetch(new URL(route, base), {
                ...options,
                headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: AbortSignal.timeout(5000),
            });
            const setCookie = response.headers.get('set-cookie');
            if (setCookie) cookie = setCookie.split(';')[0];
            const text = await response.text();
            return { status: response.status, headers: response.headers, text, body: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : undefined };
        },
    };
}

function barrier() {
    let enter, release;
    const entered = new Promise(resolve => { enter = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    return { entered, release, wait: async () => { enter(); await gate; } };
}

module.exports = { alice, bob, loggedIn, fixture, httpClient, barrier, ObjectId };
