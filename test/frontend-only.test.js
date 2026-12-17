const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createRequire } = require('node:module');

for (const env of [
    {},
    { MONGO_URI: '' },
    { MONGO_URI: '   ', FRONTEND_ONLY: 'false', NODE_ENV: 'production' },
    { MONGO_URI: 'invalid-uri', FRONTEND_ONLY: 'true' },
]) {
    test(`frontend-only serves static files without loading backend modules: ${JSON.stringify(env)}`, async t => {
        const filename = path.resolve(__dirname, '../app.js');
        const localRequire = createRequire(filename);
        const module = { exports: {} };
        vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
            require(name) {
                if (name === 'dotenv') return { config() {} };
                assert.ok(!name.startsWith('./routes') && !name.startsWith('./lib') &&
                    name !== 'express-session' && name !== './docs', `unexpected backend module: ${name}`);
                return localRequire(name);
            },
            process: { env }, module, __dirname: path.dirname(filename), console,
        });
        const app = module.exports;
        assert.equal(app.get('frontendOnly'), true);
        const server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
        const base = `http://127.0.0.1:${server.address().port}`;
        const index = await fetch(`${base}/index.html`, { redirect: 'manual' });
        assert.equal(index.status, 302);
        assert.equal(index.headers.get('location'), '/');
        await index.text();

        for (const file of ['index.html', 'login.html', 'tasks.html', 'stylesheets/style.css']) {
            const response = await fetch(`${base}/${file}`);
            assert.equal(response.status, 200);
            assert.equal(await response.text(), fs.readFileSync(path.resolve(__dirname, '../public', file), 'utf8'));
            assert.equal(response.headers.get('set-cookie'), null);
        }
        for (const [route, method] of [['/user', 'GET'], ['/task', 'GET'], ['/login/', 'POST'], ['/docs/', 'GET']]) {
            assert.equal((await fetch(base + route, { method })).status, 404);
        }
    });
}

test('real entrypoint starts without MongoDB or SESSION_SECRET and exits after SIGTERM', { timeout: 10000 }, async t => {
    const child = spawn(process.execPath, ['bin/www'], {
        cwd: path.resolve(__dirname, '..'),
        env: { ...process.env, MONGO_URI: '', SESSION_SECRET: '', FRONTEND_ONLY: 'false', PORT: '0', DOTENV_CONFIG_QUIET: 'true' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
    let output = '';
    await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', code => reject(new Error(`Exited before readiness (${code}): ${output}`)));
        child.stderr.on('data', chunk => { output += chunk; });
        child.stdout.on('data', chunk => {
            output += chunk;
            if (output.includes('Mode: frontend-only')) resolve();
        });
    });
    const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
    child.kill('SIGTERM');
    // Windows forcefully terminates the child instead of running its signal handler.
    const expected = process.platform === 'win32'
        ? { code: null, signal: 'SIGTERM' }
        : { code: 0, signal: null };
    assert.deepEqual(await exited, expected);
    assert.doesNotMatch(output, /Failed to|MongoParseError/);
});
