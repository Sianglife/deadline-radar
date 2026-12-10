const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { getTaipeiReminderRange, buildReminderTaskFilter, findReminderTasks } = require('../lib/reminder-tasks');

for (const [now, days, start, end] of [
    ['2026-12-17T08:30:00+08:00', 3, '2026-12-16T16:00:00.000Z', '2026-12-20T16:00:00.000Z'],
    ['2026-12-17T08:30:00+08:00', 0, '2026-12-16T16:00:00.000Z', '2026-12-17T16:00:00.000Z'],
    ['2026-12-17T15:59:59.999Z', 0, '2026-12-16T16:00:00.000Z', '2026-12-17T16:00:00.000Z'],
    ['2026-12-17T16:00:00Z', 0, '2026-12-17T16:00:00.000Z', '2026-12-18T16:00:00.000Z'],
    ['2026-12-31T08:30:00+08:00', 1, '2026-12-30T16:00:00.000Z', '2027-01-01T16:00:00.000Z'],
    ['2028-02-28T08:30:00+08:00', 1, '2028-02-27T16:00:00.000Z', '2028-02-29T16:00:00.000Z'],
]) {
    test(`Taipei range includes ${days} days ahead from ${now}`, () => {
        const date = new Date(now);
        const range = getTaipeiReminderRange(date, days);
        assert.equal(range.start.toISOString(), start);
        assert.equal(range.endExclusive.toISOString(), end);
        assert.equal(date.toISOString(), new Date(now).toISOString());
    });
}

test('invalid clocks, preferences and owners are rejected before database access', async () => {
    for (const days of [-1, 1.5, '3', NaN, Infinity, undefined]) {
        assert.throws(() => getTaipeiReminderRange(new Date(), days), TypeError);
    }
    for (const now of [new Date(NaN), '2026-12-17', undefined]) {
        assert.throws(() => getTaipeiReminderRange(now, 3), TypeError);
    }
    await assert.rejects(findReminderTasks({ collection() { assert.fail('unexpected database access'); } }, {}, new Date()), TypeError);
});

test('safe integer preferences beyond Date range do not invent a smaller reminder limit', () => {
    const filter = buildReminderTaskFilter({ email: 'owner@example.com', preference: Number.MAX_SAFE_INTEGER }, new Date('2026-12-17T00:30Z'));
    assert.equal(filter.endTime.$lt, undefined);
});

test('query receives a fixed clock, forwards its transaction session and does not update tasks', async () => {
    const user = { email: 'owner@example.com', preference: 3 };
    const now = new Date('2026-12-17T00:30Z'), session = {};
    const tasks = [{ title: 'legacy task' }];
    const db = { collection(name) {
        assert.equal(name, 'tasks');
        return { find(filter, options) {
            assert.equal(filter.owner, user.email);
            assert.deepEqual(filter.type.$in, ['homework', 'test']);
            assert.deepEqual(filter.notified, { $ne: true });
            assert.equal(filter.endTime.$gt.getTime(), now.getTime());
            assert.equal(options.session, session);
            return { sort() { return { toArray: async () => tasks }; } };
        } };
    } };
    assert.equal(await findReminderTasks(db, user, now, { session }), tasks);
});

test('date boundaries are independent of the host timezone', () => {
    const filename = require.resolve('../lib/reminder-tasks');
    const script = `const r=require(${JSON.stringify(filename)}).getTaipeiReminderRange(new Date('2026-12-17T16:00Z'),3); console.log(r.start.toISOString(),r.endExclusive.toISOString());`;
    for (const TZ of ['UTC', 'America/Los_Angeles', 'Asia/Taipei']) {
        const result = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout.trim(), '2026-12-17T16:00:00.000Z 2026-12-21T16:00:00.000Z');
    }
});
