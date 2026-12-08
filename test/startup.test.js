const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

const settle = () => new Promise(setImmediate);

function startServer() {
    const connection = deferred();
    const index = deferred();
    const state = { indexCalls: 0, listenCalls: 0, closeCalls: 0, errors: [] };
    const server = new EventEmitter();
    server.listening = false;
    server.listen = () => { state.listenCalls++; server.listening = true; };
    const processStub = new EventEmitter();
    processStub.env = {};
    processStub.exit = () => assert.fail('shutdown should not time out');
    const client = {
        connect: () => connection.promise,
        db(name) {
            assert.equal(name, 'test-database');
            return {
                collection(name) {
                    assert.equal(name, 'users');
                    return {
                        createIndex(keys, options) {
                            assert.equal(keys.email, 1);
                            assert.equal(options.unique, true);
                            state.indexCalls++;
                            return index.promise;
                        },
                    };
                },
            };
        },
        async close() { state.closeCalls++; },
    };
    const modules = {
        '../app': { set() {} },
        debug: () => () => {},
        http: { createServer: () => server },
        '../lib/db': { client, mongo_db_name: 'test-database' },
    };
    const filename = path.resolve(__dirname, '../bin/www');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        require(name) {
            assert.ok(Object.hasOwn(modules, name), `unexpected module: ${name}`);
            return modules[name];
        },
        process: processStub,
        console: { error: (...args) => state.errors.push(args) },
        setTimeout: () => ({ unref() {} }),
        clearTimeout() {},
    }, { filename });
    return { connection, index, state, process: processStub };
}

test('server waits for both connection and email unique index before listening', async () => {
    const h = startServer();
    assert.equal(h.state.indexCalls, 0);
    assert.equal(h.state.listenCalls, 0);

    h.connection.resolve();
    await settle();
    assert.equal(h.state.indexCalls, 1);
    assert.equal(h.state.listenCalls, 0);

    h.index.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 1);
    assert.equal(h.state.errors.length, 0);
});

test('connection failure stops startup and closes the database client', async () => {
    const h = startServer();
    const error = new Error('connection failed');
    h.connection.reject(error);
    await settle();
    assert.equal(h.state.indexCalls, 0);
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.process.exitCode, 1);
    assert.equal(h.state.errors[0][1], error);
});

test('index failure stops startup and closes the database client', async () => {
    const h = startServer();
    h.connection.resolve();
    await settle();
    const error = Object.assign(new Error('duplicate emails prevent index creation'), { code: 11000 });
    h.index.reject(error);
    await settle();
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.process.exitCode, 1);
    assert.equal(h.state.errors[0][1], error);
});

test('shutdown during index creation waits for initialization without starting the server', async () => {
    const h = startServer();
    h.connection.resolve();
    await settle();
    h.process.emit('SIGTERM');
    await settle();
    assert.equal(h.state.closeCalls, 0);

    h.index.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.state.closeCalls, 1);
});

test('loading lib/db only constructs the shared client without starting database operations', () => {
    class MongoClient {
        constructor(uri) { assert.equal(uri, 'mongodb://isolated-test'); }
        db() { assert.fail('database initialization belongs in the startup flow'); }
        connect() { assert.fail('connection belongs in the startup flow'); }
    }
    const module = { exports: {} };
    const filename = path.resolve(__dirname, '../lib/db.js');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        require: () => ({ MongoClient }),
        process: { env: { MONGO_URI: 'mongodb://isolated-test', MONGO_DB_NAME: 'test-database' } },
        module,
    }, { filename });
    assert.ok(module.exports.client instanceof MongoClient);
    assert.equal(module.exports.mongo_db_name, 'test-database');
});
