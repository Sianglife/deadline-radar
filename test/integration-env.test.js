const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const integrationFile = path.resolve(__dirname, 'mongodb.integration.test.js');

// Load the actual test setup in a child process, but only inspect registration:
// do not execute its test callback or connect to any database.
const script = `
const Module = require('node:module');
const load = Module._load;
Module._load = function (name, ...args) {
    if (name === 'node:test') return (title, options) => {
        console.log(JSON.stringify({ uri: process.env.TEST_MONGO_URI || null, skip: options.skip }));
    };
    return load.call(this, name, ...args);
};
require(${JSON.stringify(integrationFile)});
`;

function inspectConfiguration(t, contents, explicitUri) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deadline-radar-env-'));
    t.after(() => {
        assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
        assert.ok(path.basename(directory).startsWith('deadline-radar-env-'));
        fs.rmSync(directory, { recursive: true, force: true });
    });
    fs.writeFileSync(path.join(directory, '.env'), contents);
    const env = { ...process.env };
    delete env.TEST_MONGO_URI;
    delete env.MONGO_URI;
    if (explicitUri) env.TEST_MONGO_URI = explicitUri;
    const result = spawnSync(process.execPath, ['-e', script], {
        cwd: directory, env, encoding: 'utf8', timeout: 10000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim());
}

test('integration setup reads TEST_MONGO_URI from .env', t => {
    const result = inspectConfiguration(t, 'TEST_MONGO_URI=mongodb://test-from-file.invalid\n');
    assert.deepEqual(result, { uri: 'mongodb://test-from-file.invalid', skip: false });
});

test('explicit TEST_MONGO_URI takes precedence over .env', t => {
    const result = inspectConfiguration(t, 'TEST_MONGO_URI=mongodb://test-from-file.invalid\n', 'mongodb://explicit-test.invalid');
    assert.deepEqual(result, { uri: 'mongodb://explicit-test.invalid', skip: false });
});

test('application MONGO_URI in .env never enables integration tests', t => {
    const result = inspectConfiguration(t, 'MONGO_URI=mongodb://application.invalid\nMONGO_DB_NAME=application\n');
    assert.deepEqual(result, { uri: null, skip: true });
});
