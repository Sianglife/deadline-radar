const assert = require('node:assert/strict');
const test = require('node:test');
const { MongoStore } = require('connect-mongo');
const loadSessionStore = require('../test-support/session-store');

function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

const settle = () => new Promise(setImmediate);

function createStore({ closeError } = {}) {
    const connection = deferred(), index = deferred();
    const state = { instances: 0, closes: 0, indexCalls: 0 };
    class MongoClient {
        constructor(uri) {
            state.instances++;
            assert.equal(uri, 'mongodb://isolated-test');
        }
        connect() { return connection.promise; }
        db(name) {
            assert.equal(name, 'session');
            return { collection(name) {
                assert.equal(name, 'sessions');
                return { createIndex(keys, options) {
                    assert.equal(keys.expires, 1);
                    assert.equal(options.expireAfterSeconds, 0);
                    state.indexCalls++;
                    return index.promise;
                } };
            } };
        }
        async close() {
            state.closes++;
            if (closeError) throw closeError;
        }
    }
    const api = loadSessionStore(MongoClient);
    return { api, connection, index, state };
}

test('connect-mongo readiness waits for connection and TTL index using a single session client', async () => {
    const h = createStore();
    let ready = false;
    const waiting = h.api.waitUntilReady().then(() => { ready = true; });
    await settle();
    assert.equal(ready, false);
    assert.ok(h.api.store instanceof MongoStore);
    assert.equal(h.state.indexCalls, 0);
    h.connection.resolve();
    await settle();
    assert.equal(h.state.indexCalls, 1);
    assert.equal(ready, false);
    h.index.resolve();
    await waiting;
    await h.api.waitUntilReady();
    assert.equal(ready, true);
    assert.equal(h.state.instances, 1);
    assert.equal(h.state.indexCalls, 1);
    await h.api.close();
    assert.equal(h.state.closes, 1);
});

for (const stage of ['connection', 'TTL index']) {
    test(`${stage} rejection is handled immediately and the failed session client is still closed`, async () => {
        const h = createStore();
        const error = new Error(`${stage} initialization failed`);
        if (stage === 'connection') h.connection.reject(error);
        else {
            h.connection.resolve();
            await settle();
            h.index.reject(error);
        }
        // Expose unhandled rejections before startup observes the failure.
        await settle();
        await assert.rejects(h.api.waitUntilReady(), actual => actual === error);
        await h.api.close();
        assert.equal(h.state.closes, 1);
    });

    test(`closing during ${stage} initialization waits before releasing the session client`, async () => {
        const h = createStore();
        if (stage === 'TTL index') {
            h.connection.resolve();
            await settle();
        }
        const closing = h.api.close();
        await settle();
        assert.equal(h.state.closes, 0);
        h.connection.resolve();
        h.index.resolve();
        await closing;
        assert.equal(h.state.closes, 1);
    });
}

test('connect-mongo close failures propagate to the shutdown handler', async () => {
    const error = new Error('session client close failed');
    const h = createStore({ closeError: error });
    h.connection.resolve();
    h.index.resolve();
    await assert.rejects(h.api.close(), actual => actual === error);
    assert.equal(h.state.closes, 1);
});
