const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const taskTime = require('../public/javascripts/task-time');
const parseDeadline = require('../lib/deadline');
const { fixture, alice, ObjectId } = require('../test-support/fixture');

test('Taiwan form input includes seconds and +08:00 and round-trips UTC API values', () => {
    for (const [input, utc] of [
        ['2026-12-14T23:59', '2026-12-14T15:59:00.000Z'],
        ['2027-01-01T00:15:00', '2026-12-31T16:15:00.000Z'],
        ['2024-02-29T12:34:56.123', '2024-02-29T04:34:56.123Z'],
    ]) {
        const endTime = taskTime.toEndTime(input);
        assert.match(endTime, /:\d{2}(?:\.\d{1,3})?\+08:00$/);
        assert.equal(parseDeadline(endTime).toISOString(), utc);
        assert.equal(new Date(taskTime.toEndTime(taskTime.toInput(utc))).toISOString(), utc);
    }
    assert.equal(taskTime.format('2026-12-31T16:15:00Z'), '2027/01/01 00:15:00');
});

test('impossible dates and malformed local input fail before a request is made', () => {
    for (const input of ['', '2026-02-29T12:00', '2026-02-30T12:00', '2026-04-31T12:00',
        '2026-12-14T24:00', '2026-12-14T23:60', '2026-12-14T23:59:60',
        '2026-12-14T23:59Z', '2026-12-14T23:59:00+08:00', '2026-12-14T23:59.123',
        '2026-12-14T23:59:00.1234']) {
        assert.throws(() => taskTime.toEndTime(input), Error, input);
    }
});

test('remaining days use Taiwan calendar dates across midnight and year boundaries', () => {
    const now = new Date('2026-12-31T16:01:00Z'); // January 1 in Taiwan
    assert.equal(taskTime.remainingDays('2026-12-31T15:59:00Z', now), -1);
    assert.equal(taskTime.remainingDays('2027-01-01T15:59:00Z', now), 0);
    assert.equal(taskTime.remainingDays('2027-01-02T00:00:00+08:00', now), 1);
});

test('the existing task API stores the form time as UTC and returns an editable ISO instant', async () => {
    const course = new ObjectId();
    const h = fixture({ courses: [{ _id: course, owner: alice, name: '資料結構' }] });
    const response = await h.request('task', 'post', '/add', {
        title: '作業', type: 'homework', course_id: String(course),
        endTime: taskTime.toEndTime('2027-01-01T00:15:12.123'),
    });
    assert.equal(response.statusCode, 200);
    assert.equal(h.db.rows('tasks')[0].endTime.toISOString(), '2026-12-31T16:15:12.123Z');
    const list = await h.request('task', 'get', '/');
    assert.equal(list.body.tasks[0].endTime, '2026-12-31T16:15:12.123Z');
    assert.equal(taskTime.toInput(list.body.tasks[0].endTime), '2027-01-01T00:15:12.123');
});

test('form conversion and day calculations are independent of the device time zone', () => {
    const script = `const time = require(${JSON.stringify(require.resolve('../public/javascripts/task-time'))});
        process.stdout.write(JSON.stringify([
            time.toEndTime('2027-01-01T00:15'),
            time.toInput('2026-12-31T16:15:00.123Z'),
            time.remainingDays('2027-01-02T00:00:00+08:00', new Date('2026-12-31T16:01:00Z'))
        ]));`;
    for (const TZ of ['UTC', 'Asia/Taipei', 'America/Los_Angeles']) {
        const result = JSON.parse(execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' }));
        assert.deepEqual(result, ['2027-01-01T00:15:00+08:00', '2027-01-01T00:15:00.123', 1]);
    }
});
