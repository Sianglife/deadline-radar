const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const session = require('express-session');

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

const settle = () => new Promise(setImmediate);

function loadSessionStore(factory) {
    const filename = path.resolve(__dirname, '../lib/session-store.js');
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module,
        process: { env: { MONGO_URI: 'mongodb://isolated-test' } },
        require(name) {
            if (name === 'express-session') return session;
            assert.equal(name, 'connect-mongodb-session');
            return factory;
        },
    }, { filename });
    return module.exports;
}

function createStore({ closeError } = {}) {
    const initialization = deferred();
    const state = { instances: 0, closes: 0 };
    const api = loadSessionStore(connect => {
        assert.equal(connect, session);
        return class Store {
            constructor(options) {
                state.instances++;
                assert.equal(options.uri, 'mongodb://isolated-test');
                assert.equal(options.databaseName, 'session');
                state.store = this;
                this.initialConnectionPromise = initialization.promise;
                this.client = { async close() {
                    state.closes++;
                    if (closeError) throw closeError;
                } };
            }
        };
    });
    return { api, initialization, state };
}

test('the shared store waits for initialization and does not create another client when awaited twice', async () => {
    const h = createStore();
    let ready = false;
    const waiting = h.api.waitUntilReady().then(() => { ready = true; });
    await settle();
    assert.equal(ready, false);
    assert.equal(h.api.store, h.state.store);
    h.initialization.resolve();
    await waiting;
    await h.api.waitUntilReady();
    assert.equal(ready, true);
    assert.equal(h.state.instances, 1);
});

test('initialization rejection is handled immediately and its original error remains observable by startup', async () => {
    const h = createStore();
    const error = new Error('session initialization failed');
    h.initialization.reject(error);
    // Waiting a turn before calling waitUntilReady exposes any unhandled rejection.
    await settle();
    await assert.rejects(h.api.waitUntilReady(), actual => actual === error);
    await h.api.close();
    assert.equal(h.state.closes, 1);
});

test('closing during initialization waits before releasing the Session Store client', async () => {
    const h = createStore();
    const closing = h.api.close();
    await settle();
    assert.equal(h.state.closes, 0);
    h.initialization.resolve();
    await closing;
    assert.equal(h.state.closes, 1);
});

test('Session Store close failures propagate to the shutdown handler', async () => {
    const error = new Error('session client close failed');
    const h = createStore({ closeError: error });
    h.initialization.resolve();
    await assert.rejects(h.api.close(), actual => actual === error);
    assert.equal(h.state.closes, 1);
});

for (const stage of ['connection', 'TTL index']) {
    test(`the installed MongoStore's ${stage} failure is caught and its client can still be closed`, async () => {
        const error = new Error(`simulated ${stage} failure`);
        let closes = 0;
        class MongoClient {
            async connect() { if (stage === 'connection') throw error; return this; }
            db() { return { collection: () => ({ async createIndex() { throw error; } }) }; }
            async close() { closes++; }
        }
        const filename = require.resolve('connect-mongodb-session');
        const localRequire = createRequire(filename);
        const vendor = { exports: {} };
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
            module: vendor,
            process,
            require: name => name === 'mongodb' ? { MongoClient } : localRequire(name),
        }, { filename });
        const api = loadSessionStore(vendor.exports);
        await settle();
        await assert.rejects(api.waitUntilReady(), actual => actual.message.includes(error.message));
        await api.close();
        assert.equal(closes, 1);
    });
}
