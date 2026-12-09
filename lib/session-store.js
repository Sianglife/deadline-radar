const session = require('express-session');
const MongoStore = require('connect-mongodb-session')(session);

const store = new MongoStore({
    uri: process.env.MONGO_URI,
    databaseName: 'session',
});

// Observe rejection immediately, including when app.js is loaded before startup.
// Preserve the failure so waitUntilReady() can report it to the startup handler.
const initialization = store.initialConnectionPromise.then(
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
    await store.client.close();
}

module.exports = { store, waitUntilReady, close };
