const assert = require('node:assert/strict');
const test = require('node:test');
const { createReminderHistory } = require('../lib/reminder-history');

test('invalid history operations fail before accessing or mutating stored data', async () => {
    const history = new Proxy({}, { get() { return () => assert.fail('Unexpected database operation'); } });
    const api = createReminderHistory({ client: { db: () => ({ collection: () => history }) }, databaseName: 'unused' });
    const now = new Date('2026-12-17T00:30Z');
    const renderEmail = () => ({ subject: 'test', text: 'test' });
    await assert.rejects(api.createScheduledBatch({ now: new Date(NaN), from: 'test', renderEmail }), TypeError);
    await assert.rejects(api.createScheduledBatch({ now, from: '', renderEmail }), TypeError);
    await assert.rejects(api.createScheduledBatch({ now, from: 'test' }), TypeError);
    await assert.rejects(api.getBatchForRetry(new Date(NaN)), TypeError);
    for (const leaseMs of [undefined, 0, -1, 1.5, '60000', Infinity]) {
        await assert.rejects(api.claimRecipient({ now, leaseMs }), TypeError);
    }
    await assert.rejects(api.renewClaim({ now, leaseMs: 60000, claimToken: '' }), TypeError);
    await assert.rejects(api.recordFailure({ now, claimToken: 'test', status: 'succeeded', reason: 'unknown_error' }), TypeError);
    await assert.rejects(api.recordFailure({ now, claimToken: 'test', status: 'unknown', reason: 'raw error message' }), TypeError);
    await assert.rejects(api.recordSuccess({ now, claimToken: 'test', resendEmailId: '' }), TypeError);
});
