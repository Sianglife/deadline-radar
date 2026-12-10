const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { initializeDatabase } = require('../lib/initialize-database');

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

const settle = () => new Promise(setImmediate);

function startServer({ env = {}, httpCloseError, databaseCloseError, sessionCloseError, sessionPending = false, pingPending = false, historyPending = false } = {}) {
    const connection = deferred();
    const index = deferred();
    const sessionReady = deferred();
    const ping = deferred();
    const historyIndexes = deferred();
    if (!sessionPending) sessionReady.resolve();
    if (!pingPending) ping.resolve();
    if (!historyPending) historyIndexes.resolve();
    const state = { indexCalls: 0, pingCalls: 0, historyIndexCalls: 0, listenCalls: 0, closeCalls: 0, sessionCloseCalls: 0, httpCloseCalls: 0, errors: [], exits: [], events: [] };
    const server = new EventEmitter();
    server.listening = false;
    server.listen = port => { state.port = port; state.listenCalls++; server.listening = true; server.emit('listening'); };
    server.address = () => typeof state.port === 'string' ? state.port : { port: state.port };
    server.close = callback => {
        state.httpCloseCalls++;
        state.events.push('http-close');
        server.listening = false;
        callback(httpCloseError);
    };
    const processStub = new EventEmitter();
    processStub.env = env;
    processStub.exit = code => state.exits.push(code);
    const client = {
        connect: () => connection.promise,
        db(name) {
            assert.equal(name, 'test-database');
            return {
                command(command) {
                    assert.equal(command.ping, 1);
                    state.pingCalls++;
                    return ping.promise;
                },
                collection(name) {
                    if (name === 'notify-history') {
                        return { createIndexes() {
                            state.historyIndexCalls++;
                            return historyIndexes.promise;
                        } };
                    }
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
        async close() {
            state.closeCalls++;
            state.events.push('database-close');
            if (databaseCloseError) throw databaseCloseError;
        },
    };
    const modules = {
        '../app': { set() {} },
        debug: () => () => {},
        http: { createServer: () => server },
        '../lib/db': { client, mongo_db_name: 'test-database' },
        '../lib/initialize-database': { initializeDatabase },
        '../lib/session-store': {
            waitUntilReady: () => sessionReady.promise,
            async close() {
                state.sessionCloseCalls++;
                state.events.push('session-close');
                if (sessionCloseError) throw sessionCloseError;
            },
        },
    };
    const filename = path.resolve(__dirname, '../bin/www');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        require(name) {
            assert.ok(Object.hasOwn(modules, name), `unexpected module: ${name}`);
            return modules[name];
        },
        process: processStub,
        console: { error: (...args) => state.errors.push(args) },
        setTimeout: callback => { state.timeout = callback; return { unref() {} }; },
        clearTimeout() { state.timeout = null; },
    }, { filename });
    return { connection, index, ping, historyIndexes, sessionReady, state, process: processStub, server };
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

for (const [PORT, expected] of [[undefined, 3000], ['8080', 8080], ['0', 0], ['test-pipe', 'test-pipe']]) {
    test(`startup normalizes the configured port ${PORT ?? '(default)'}`, async () => {
        const h = startServer({ env: PORT === undefined ? {} : { PORT } });
        h.connection.resolve();
        h.index.resolve();
        await settle();
        assert.equal(h.state.port, expected);
        assert.equal(h.state.errors.length, 0);
    });
}

test('shutdown closes the HTTP server before the database and is idempotent across signals', async () => {
    const h = startServer();
    h.connection.resolve();
    h.index.resolve();
    await settle();
    h.process.emit('SIGTERM');
    h.process.emit('SIGINT');
    await settle();
    assert.equal(h.state.events[0], 'http-close');
    assert.deepEqual(h.state.events.slice(1).sort(), ['database-close', 'session-close']);
    assert.equal(h.state.httpCloseCalls, 1);
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.state.sessionCloseCalls, 1);
    assert.equal(h.state.timeout, null);
    assert.deepEqual(h.state.exits, []);
});

for (const failure of ['http', 'database', 'session']) {
    test(`${failure} close failure is logged and marks shutdown as failed`, async () => {
        const error = new Error(`${failure} close failure`);
        const options = { http: 'httpCloseError', database: 'databaseCloseError', session: 'sessionCloseError' };
        const h = startServer({ [options[failure]]: error });
        h.connection.resolve();
        h.index.resolve();
        await settle();
        h.process.emit('SIGTERM');
        await settle();
        assert.equal(h.process.exitCode, 1);
        assert.equal(h.state.closeCalls, 1);
        assert.equal(h.state.sessionCloseCalls, 1);
        assert.equal(h.state.errors[0][1], error);
        assert.equal(h.state.timeout, null);
    });
}

for (const error of [
    { syscall: 'listen', code: 'EACCES' },
    { syscall: 'listen', code: 'EADDRINUSE' },
    { syscall: 'listen', code: 'UNKNOWN' },
    { syscall: 'read', code: 'ECONNRESET' },
]) {
    test(`server error ${error.code} is handled without leaving the database open`, async () => {
        const h = startServer();
        h.connection.resolve();
        h.index.resolve();
        await settle();
        h.server.emit('error', error);
        await settle();
        assert.equal(h.process.exitCode, 1);
        assert.equal(h.state.closeCalls, 1);
        assert.equal(h.state.errors.length, 1);
    });
}

test('shutdown timeout forces exit while initialization is still pending', async () => {
    const h = startServer();
    h.process.emit('SIGTERM');
    h.state.timeout();
    assert.deepEqual(h.state.exits, [1]);
    assert.deepEqual(h.state.errors, [['Shutdown timed out']]);
    h.connection.resolve();
    h.index.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.state.closeCalls, 1);
});

test('startup waits for Session Store initialization after the business database is ready', async () => {
    const h = startServer({ sessionPending: true });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 0);
    h.sessionReady.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 1);
});

test('Session Store initialization failure prevents listening and closes both clients', async () => {
    const h = startServer({ sessionPending: true });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    const error = new Error('session database or TTL index initialization failed');
    h.sessionReady.reject(error);
    await settle();
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.process.exitCode, 1);
    assert.equal(h.state.errors[0][1], error);
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.state.sessionCloseCalls, 1);
    assert.equal(h.state.timeout, null);
});

for (const failure of ['database', 'session']) {
    test(`${failure} initialization failure waits for the other initialization before closing clients`, async () => {
        const h = startServer({ sessionPending: true });
        const error = new Error(`${failure} initialization failed`);
        if (failure === 'database') h.connection.reject(error);
        else h.sessionReady.reject(error);
        await settle();
        assert.equal(h.state.listenCalls, 0);
        assert.equal(h.state.closeCalls, 0);
        assert.equal(h.state.sessionCloseCalls, 0);
        assert.equal(h.process.exitCode, 1);
        if (failure === 'database') h.sessionReady.resolve();
        else { h.connection.resolve(); h.index.resolve(); }
        await settle();
        assert.equal(h.state.closeCalls, 1);
        assert.equal(h.state.sessionCloseCalls, 1);
        assert.equal(h.state.listenCalls, 0);
    });
}

test('shutdown during Session Store initialization never starts HTTP and releases both clients afterward', async () => {
    const h = startServer({ sessionPending: true });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    h.process.emit('SIGTERM');
    await settle();
    assert.equal(h.state.closeCalls, 0);
    assert.equal(h.state.sessionCloseCalls, 0);
    h.sessionReady.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.state.sessionCloseCalls, 1);
});

test('both client close failures are recorded without skipping either close attempt', async () => {
    const databaseError = new Error('database close failed');
    const sessionError = new Error('session close failed');
    const h = startServer({ databaseCloseError: databaseError, sessionCloseError: sessionError });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    h.process.emit('SIGTERM');
    await settle();
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.state.sessionCloseCalls, 1);
    assert.deepEqual(h.state.errors.map(args => args[1]), [databaseError, sessionError]);
    assert.equal(h.process.exitCode, 1);
    assert.equal(h.state.timeout, null);
});

test('startup waits for ping before creating indexes or accepting HTTP', async () => {
    const h = startServer({ pingPending: true });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    assert.equal(h.state.pingCalls, 1);
    assert.equal(h.state.indexCalls, 0);
    assert.equal(h.state.listenCalls, 0);
    h.ping.resolve();
    await settle();
    assert.equal(h.state.historyIndexCalls, 1);
    assert.equal(h.state.listenCalls, 1);
});

test('startup waits for notify-history indexes after the email index', async () => {
    const h = startServer({ historyPending: true });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    assert.equal(h.state.historyIndexCalls, 1);
    assert.equal(h.state.listenCalls, 0);
    h.historyIndexes.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 1);
});

for (const stage of ['ping', 'historyIndexes']) {
    test(`${stage} failure prevents listening and releases both MongoDB clients`, async () => {
        const h = startServer({ pingPending: true, historyPending: true });
        const error = new Error(`${stage} failed`);
        h.connection.resolve();
        h.index.resolve();
        await settle();
        if (stage === 'ping') h.ping.reject(error);
        else { h.ping.resolve(); await settle(); h.historyIndexes.reject(error); }
        await settle();
        assert.equal(h.state.listenCalls, 0);
        assert.equal(h.state.closeCalls, 1);
        assert.equal(h.state.sessionCloseCalls, 1);
        assert.equal(h.process.exitCode, 1);
    });
}

test('shutdown during notify-history initialization waits and never starts HTTP', async () => {
    const h = startServer({ historyPending: true });
    h.connection.resolve();
    h.index.resolve();
    await settle();
    h.process.emit('SIGTERM');
    await settle();
    assert.equal(h.state.closeCalls, 0);
    assert.equal(h.state.sessionCloseCalls, 0);
    h.historyIndexes.resolve();
    await settle();
    assert.equal(h.state.listenCalls, 0);
    assert.equal(h.state.closeCalls, 1);
    assert.equal(h.state.sessionCloseCalls, 1);
});
