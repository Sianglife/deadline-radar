const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const vm = require('node:vm');

// Inject only the client/URI; exercise the application's actual connect-mongo setup.
module.exports = function loadSessionStore(MongoClient, uri = 'mongodb://isolated-test') {
    const filename = path.resolve(__dirname, '../lib/session-store.js');
    const localRequire = createRequire(filename);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module,
        process: { env: { MONGO_URI: uri } },
        require: name => name === 'mongodb' ? { MongoClient } : localRequire(name),
    }, { filename });
    return module.exports;
};
