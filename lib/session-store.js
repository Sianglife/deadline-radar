const { MongoClient } = require('mongodb');
const { MongoStore } = require('connect-mongo');

const client = new MongoClient(process.env.MONGO_URI);
const store = MongoStore.create({
    client,
    dbName: 'session',
    collectionName: 'sessions',
    // Preserve the existing { _id, session: object, expires: Date } documents.
    stringify: false,
    // Startup owns TTL initialization so readiness and shutdown can await it.
    autoRemove: 'disabled',
});

// Observe rejection immediately, including when app.js is loaded before startup.
// Preserve the failure so waitUntilReady() can report it to the startup handler.
const initialization = client.connect().then(() =>
    client.db('session').collection('sessions').createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
).then(
    () => ({ ok: true }),
    error => ({ ok: false, error })
);

async function waitUntilReady() {
    const result = await initialization;
    if (!result.ok) throw result.error;
}

async function close() {
    // A failed initialization must not prevent releasing its partially opened client.
    await initialization;
    await store.close();
}

module.exports = { store, waitUntilReady, close };
