const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const parseDeadline = require('../lib/deadline');

const valid = [
    ['0000-01-01T00:00:00Z', '0000-01-01T00:00:00.000Z'],
    ['9999-12-31T23:59:59.999Z', '9999-12-31T23:59:59.999Z'],
    ['0000-01-01T00:00:00-01:00', '0000-01-01T01:00:00.000Z'],
    ['9999-12-31T23:59:59+01:00', '9999-12-31T22:59:59.000Z'],
    ['2026-12-14T23:59:00Z', '2026-12-14T23:59:00.000Z'],
    ['2026-12-14T23:59:00+08:00', '2026-12-14T15:59:00.000Z'],
    ['2026-12-14T23:59:00-05:30', '2026-12-15T05:29:00.000Z'],
    ['2026-01-01T00:00:00+08:00', '2025-12-31T16:00:00.000Z'],
    ['2026-12-14T00:15:00+05:45', '2026-12-13T18:30:00.000Z'],
    ['2026-12-14T23:59:00.1Z', '2026-12-14T23:59:00.100Z'],
    ['2026-12-14T23:59:00.12Z', '2026-12-14T23:59:00.120Z'],
    ['2026-12-14T23:59:00.123+08:00', '2026-12-14T15:59:00.123Z'],
    ['2024-02-29T12:00:00Z', '2024-02-29T12:00:00.000Z'],
    ['2000-02-29T12:00:00Z', '2000-02-29T12:00:00.000Z'],
    ['1900-02-28T12:00:00Z', '1900-02-28T12:00:00.000Z'],
    ['0096-02-29T12:00:00Z', '0096-02-29T12:00:00.000Z'],
    ['0099-01-01T12:00:00Z', '0099-01-01T12:00:00.000Z'],
];
const invalid = [
    '0000-01-01T00:00:00+01:00', '9999-12-31T23:59:59-01:00',
    '2026-02-30T12:00:00Z', '2026-02-29T00:00:00+08:00',
    '1900-02-29T12:00:00Z', '2100-02-29T12:00:00Z',
    '2026-04-31T12:00:00Z', '2026-00-01T12:00:00Z',
    '2026-13-01T12:00:00Z', '2026-01-00T12:00:00Z',
    '2026-01-32T12:00:00Z', '2026-12-14T24:00:00Z',
    '2026-12-14T23:60:00Z', '2026-12-14T23:59:60Z',
    '2026-12-14T23:59:00+24:00', '2026-12-14T23:59:00+08:60',
    '2026-12-14T23:59:00+0800', '2026-12-14T23:59:00',
    '2026-12-14', '2026-12-14T23:59Z', '2026-12-14 23:59:00Z',
    '2026-12-14T23:59:00.Z', '2026-12-14T23:59:00.1234Z',
    '2026-12-14T23:59:00Zjunk', '12/14/2026', '1', '',
    null, undefined, 1797289200000, true, [], {},
];

test('deadline parser preserves the instant across offsets, leap years and millisecond precision', () => {
    for (const [input, expected] of valid) {
        const result = parseDeadline(input);
        assert.ok(result instanceof Date, input);
        assert.equal(result.toISOString(), expected, input);
    }
});

test('deadline parser rejects impossible dates, ambiguous formats and invalid field types', () => {
    for (const input of invalid) {
        assert.equal(parseDeadline(input), null, JSON.stringify(input));
    }
});

function taskRoute() {
    const writes = [];
    let databaseCalls = 0;
    const client = {
        withSession: callback => callback({ withTransaction: operation => operation() }),
        db() {
            databaseCalls++;
            return {
                collection: name => ({
                    async insertOne(data) { writes.push(data); return { insertedId: 'task-id' }; },
                    async updateOne(_filter, update) {
                        if (name === 'tasks') writes.push(update.$set);
                        return { matchedCount: 1 };
                    },
                }),
            };
        },
    };
    const filename = path.resolve(__dirname, '../routes/task.js');
    const localRequire = createRequire(filename);
    const context = {
        module: { exports: {} },
        require: name => name === '../lib/db' ? { client, mongo_db_name: 'isolated-test' } : localRequire(name),
        console: { error: error => assert.fail(`unexpected server error: ${error}`) },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    return {
        writes,
        databaseCalls: () => databaseCalls,
        async request(method, endTime, fields = {}) {
            const body = method === 'post'
                ? { title: 'Task', endTime, course_id: '507f1f77bcf86cd799439011', type: 'homework', ...fields }
                : { task_id: '507f1f77bcf86cd799439012', endTime, ...fields };
            const route = context.module.exports.stack.find(layer => layer.route?.methods[method]);
            const res = {
                statusCode: 200,
                status(code) { this.statusCode = code; return this; },
                json(value) { this.body = JSON.parse(JSON.stringify(value)); return this; },
            };
            await route.route.stack.at(-1).handle({ body, session: { userId: 'alice@example.com' } }, res);
            return res;
        },
    };
}

for (const method of ['post', 'patch']) {
    test(`${method.toUpperCase()} task stores valid deadlines as dates and retains whitespace trimming`, async () => {
        const h = taskRoute();
        for (const [input, expected] of valid) {
            const res = await h.request(method, `  ${input}  `);
            assert.equal(res.statusCode, 200, input);
            assert.equal(h.writes.at(-1).endTime.toISOString(), expected, input);
        }
    });

    test(`${method.toUpperCase()} task rejects invalid deadlines before accessing the database`, async () => {
        const h = taskRoute();
        for (const input of invalid) {
            if (method === 'patch' && input === undefined) continue;
            const res = await h.request(method, input);
            assert.equal(res.statusCode, 400, JSON.stringify(input));
            assert.deepEqual(res.body, { message: 'invalid endTime' });
        }
        assert.equal(h.databaseCalls(), 0);
        assert.equal(h.writes.length, 0);
    });
}

test('PATCH can update other fields without supplying or replacing the deadline', async () => {
    const h = taskRoute();
    const res = await h.request('patch', undefined, { title: 'Updated' });
    assert.equal(res.statusCode, 200);
    assert.equal(h.writes[0].title, 'Updated');
    assert.equal(Object.hasOwn(h.writes[0], 'endTime'), false);
});
