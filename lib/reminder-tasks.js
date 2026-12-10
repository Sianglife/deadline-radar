const DAY_MS = 24 * 60 * 60 * 1000;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

// Asia/Taipei uses UTC+08:00 without daylight saving for current task dates.
// Work with UTC timestamps so the server's local timezone cannot affect dates.
function getTaipeiReminderRange(now, countdown) {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new TypeError('now must be a valid Date');
    }
    if (!Number.isSafeInteger(countdown) || countdown < 0) {
        throw new TypeError('countdown must be a non-negative safe integer');
    }
    const startMs = Math.floor((now.getTime() + TAIPEI_OFFSET_MS) / DAY_MS) * DAY_MS - TAIPEI_OFFSET_MS;
    const end = new Date(startMs + (countdown + 1) * DAY_MS);
    return {
        start: new Date(startMs),
        // Existing preferences have no product upper bound. If the requested
        // end exceeds BSON/JS Date's range, every representable future date fits.
        endExclusive: Number.isFinite(end.getTime()) ? end : null,
    };
}

function buildReminderTaskFilter(user, now) {
    if (!user || typeof user.email !== 'string' || !user.email.trim()) {
        throw new TypeError('user must have an email');
    }
    const { start, endExclusive } = getTaipeiReminderRange(now, user.preference);
    const endTime = { $gte: start, $gt: new Date(now.getTime()) };
    if (endExclusive) endTime.$lt = endExclusive;
    return {
        owner: user.email,
        type: { $in: ['homework', 'test'] },
        endTime,
        notified: { $ne: true },
    };
}

async function findReminderTasks(db, user, now, { session } = {}) {
    const filter = buildReminderTaskFilter(user, now);
    return db.collection('tasks').find(filter, { session })
        .sort({ endTime: 1, _id: 1 }).toArray();
}

module.exports = { getTaipeiReminderRange, buildReminderTaskFilter, findReminderTasks };
