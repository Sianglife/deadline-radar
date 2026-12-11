const { randomUUID } = require('node:crypto');
const { ObjectId } = require('mongodb');
const { getTaipeiReminderRange, findReminderTasks } = require('./reminder-tasks');

const CONTROL_ID = 'deadline-reminder-control';
const INTERVAL_MS = 23 * 60 * 60 * 1000;
const TRANSACTION_OPTIONS = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } };
const FAILURE_REASONS = ['provider_rejected', 'request_timeout', 'connection_error', 'interrupted', 'unknown_error'];

function clockInfo(now) {
    const { start, endExclusive } = getTaipeiReminderRange(now, 0);
    return {
        now: new Date(now.getTime()),
        batchDate: new Date(start.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10),
        dayEnd: endExclusive,
    };
}

function requireText(value, name) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${name} is required`);
}

function leaseEnd(clock, leaseMs) {
    if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) throw new TypeError('leaseMs must be a positive safe integer');
    return new Date(Math.min(clock.now.getTime() + leaseMs, clock.dayEnd.getTime()));
}

function createReminderHistory({ client, databaseName }) {
    const db = client.db(databaseName);
    const history = db.collection('notify-history');
    const transaction = callback => client.withSession(session => session.withTransaction(
        () => callback(session), TRANSACTION_OPTIONS,
    ));

    async function ensureControl() {
        try {
            await history.updateOne({ _id: CONTROL_ID }, { $setOnInsert: { kind: 'control' } }, { upsert: true });
        } catch (error) {
            // Concurrent first requests can race to insert the same singleton.
            if (error.code !== 11000 || !await history.findOne({ _id: CONTROL_ID, kind: 'control' })) throw error;
        }
    }

    // renderEmail is a pure subject/text generator supplied by step 4. MongoDB
    // may rerun the transaction callback: never send email from this callback.
    async function createScheduledBatch({ now, from, renderEmail }) {
        const clock = clockInfo(now);
        requireText(from, 'from');
        if (typeof renderEmail !== 'function') throw new TypeError('renderEmail must be a function');
        const batchId = new ObjectId(), attemptId = randomUUID();
        await ensureControl();
        return transaction(async session => {
            const options = { session };
            const existing = await history.findOne({ kind: 'batch', batchDate: clock.batchDate }, options);
            const control = await history.findOne({ _id: CONTROL_ID, kind: 'control' }, options);
            if (!control) throw new Error('Missing reminder control record');
            let reason;
            if (existing) reason = 'same_day_batch_exists';
            else if (control.lastBatchStartedAt && clock.now - control.lastBatchStartedAt <= INTERVAL_MS) {
                reason = 'within_global_interval';
            }
            if (reason) {
                const ignored = {
                    kind: 'ignored', attemptId, attemptedAt: clock.now, batchDate: clock.batchDate, reason,
                    ...(existing ? { batchId: existing._id } : {}),
                    ...(control.lastBatchStartedAt ? { lastBatchStartedAt: control.lastBatchStartedAt } : {}),
                };
                await history.insertOne(ignored, options);
                return { status: 'ignored', reason, attemptId, batchDate: clock.batchDate };
            }

            // Every new batch writes this singleton. Concurrent snapshots cause
            // a write conflict and retry against the winner's committed state.
            await history.updateOne({ _id: CONTROL_ID }, {
                $set: { lastBatchStartedAt: clock.now, lastBatchId: batchId },
            }, options);
            const users = await db.collection('users').find({}, {
                session, projection: { _id: 1, name: 1, email: 1, preference: 1 },
            }).sort({ _id: 1 }).toArray();
            let recipientCount = 0, taskCount = 0;
            for (const user of users) {
                const tasks = await findReminderTasks(db, user, clock.now, options);
                if (!tasks.length) continue;
                const courseIds = tasks.map(task => task.course_id);
                const courses = await db.collection('courses').find({
                    _id: { $in: courseIds }, owner: user.email,
                }, { session, projection: { _id: 1, name: 1 } }).sort({ _id: 1 }).toArray();
                const knownCourses = new Set(courses.map(course => String(course._id)));
                if (tasks.some(task => !knownCourses.has(String(task.course_id)))) {
                    throw new Error('Reminder task has no owned course');
                }
                const snapshot = {
                    user,
                    tasks: tasks.map(task => ({
                        _id: task._id, title: task.title, description: task.description ?? '',
                        type: task.type, endTime: task.endTime, course_id: task.course_id,
                    })),
                    courses, snapshotAt: clock.now,
                };
                const { subject, text } = await renderEmail(snapshot);
                requireText(subject, 'subject');
                requireText(text, 'text');
                await history.insertOne({
                    kind: 'recipient', batchId, batchDate: clock.batchDate, userId: user._id,
                    taskIds: tasks.map(task => task._id), snapshot,
                    payload: { from, to: user.email, subject, text },
                    idempotencyKey: `deadline/${batchId}/${user._id}`,
                    status: 'pending', attemptCount: 0,
                }, options);
                recipientCount++;
                taskCount += tasks.length;
            }
            const batch = {
                _id: batchId, kind: 'batch', batchDate: clock.batchDate,
                snapshotAt: clock.now, startedAt: clock.now,
                status: recipientCount ? 'ready' : 'completed', recipientCount, taskCount,
            };
            await history.insertOne(batch, options);
            return { status: 'created', batch };
        });
    }

    async function getBatchForRetry(now) {
        const { batchDate } = clockInfo(now);
        const batch = await history.findOne({ kind: 'batch', batchDate });
        if (!batch) return null;
        const recipients = await history.find({ kind: 'recipient', batchId: batch._id })
            .sort({ _id: 1 }).toArray();
        return { batch, recipients };
    }

    async function claimRecipient({ recipientId, now, leaseMs }) {
        const clock = clockInfo(now), leaseExpiresAt = leaseEnd(clock, leaseMs);
        return history.findOneAndUpdate({
            _id: recipientId, kind: 'recipient', batchDate: clock.batchDate,
            $or: [
                { status: { $in: ['pending', 'failed', 'unknown'] } },
                { status: 'sending', leaseExpiresAt: { $lte: clock.now } },
            ],
        }, {
            $set: { status: 'sending', claimToken: randomUUID(), claimedAt: clock.now, leaseExpiresAt },
            $inc: { attemptCount: 1 },
        }, { returnDocument: 'after', includeResultMetadata: false });
    }

    function ownedClaim({ recipientId, claimToken, now }) {
        requireText(claimToken, 'claimToken');
        const clock = clockInfo(now);
        return {
            _id: recipientId, kind: 'recipient', batchDate: clock.batchDate,
            status: 'sending', claimToken, leaseExpiresAt: { $gt: clock.now },
        };
    }

    async function renewClaim(args) {
        const clock = clockInfo(args.now);
        return history.findOneAndUpdate(ownedClaim(args), {
            $max: { leaseExpiresAt: leaseEnd(clock, args.leaseMs) },
        }, { returnDocument: 'after', includeResultMetadata: false });
    }

    async function recordFailure({ status, reason, ...claim }) {
        if (!['failed', 'unknown'].includes(status) || !FAILURE_REASONS.includes(reason)) {
            throw new TypeError('A supported failure status and reason are required');
        }
        return history.findOneAndUpdate(ownedClaim(claim), {
            $set: { status, lastError: { reason, at: new Date(claim.now.getTime()) } },
            $unset: { claimToken: '', leaseExpiresAt: '' },
        }, { returnDocument: 'after', includeResultMetadata: false });
    }

    async function recordSuccess({ resendEmailId, ...claim }) {
        requireText(resendEmailId, 'resendEmailId');
        const filter = ownedClaim(claim);
        return transaction(async session => {
            const recipient = await history.findOneAndUpdate(filter, {
                $set: { status: 'succeeded', sentAt: new Date(claim.now.getTime()), resendEmailId },
                $unset: { claimToken: '', leaseExpiresAt: '', lastError: '' },
            }, { session, returnDocument: 'after', includeResultMetadata: false });
            if (!recipient) return null;
            await db.collection('tasks').updateMany({
                _id: { $in: recipient.taskIds }, owner: recipient.snapshot.user.email,
            }, { $set: { notified: true } }, { session });
            return recipient;
        });
    }

    return { createScheduledBatch, getBatchForRetry, claimRecipient, renewClaim, recordFailure, recordSuccess };
}

module.exports = { createReminderHistory };
