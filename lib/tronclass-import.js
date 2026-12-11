const parseDeadline = require('./deadline');

const MAX_ITEMS = 200;
const MAX_BODY_BYTES = 256 * 1024;

class ImportValidationError extends Error {
    constructor(error, message, field, itemIndex, status = 400) {
        super(message);
        this.status = status;
        this.body = { error, message, ...(itemIndex === undefined ? {} : { itemIndex }), field };
    }
}

function validateImport(body) {
    if (!body || !Array.isArray(body.items)) {
        throw new ImportValidationError('INVALID_REQUEST', 'items must be an array', 'items');
    }
    if (body.items.length > MAX_ITEMS) {
        throw new ImportValidationError('PAYLOAD_TOO_LARGE', `items must not exceed ${MAX_ITEMS}`, 'items', undefined, 413);
    }

    const items = new Map(), courses = new Map();
    let skipped = 0;
    for (const [index, item] of body.items.entries()) {
        const invalid = field => {
            throw new ImportValidationError('INVALID_ITEM', `invalid ${field}`, field, index);
        };
        if (!item || typeof item !== 'object' || Array.isArray(item)) invalid('item');
        if (typeof item.type !== 'string' || !item.type.trim()) invalid('type');
        if (item.type !== 'homework') {
            skipped++;
            continue;
        }
        for (const field of ['id', 'course_id']) {
            if (!Number.isSafeInteger(item[field]) || item[field] <= 0) invalid(field);
        }
        const strings = {};
        for (const [field, limit] of [['course_name', 200], ['title', 300]]) {
            if (typeof item[field] !== 'string') invalid(field);
            const value = item[field].trim();
            if (!value || [...value].length > limit) invalid(field);
            strings[field] = value;
        }
        const endTime = parseDeadline(item.end_time);
        if (!endTime) invalid('end_time');

        // Whitelist fields; IDs and ownership supplied by the caller are never
        // spread into MongoDB queries or documents.
        const normalized = {
            externalId: String(item.id), externalCourseId: String(item.course_id),
            courseName: strings.course_name, title: strings.title, endTime, type: 'homework',
        };
        const previousName = courses.get(normalized.externalCourseId);
        if (previousName !== undefined && previousName !== normalized.courseName) {
            throw new ImportValidationError('BATCH_CONFLICT', 'conflicting course_name for the same course', 'course_name', index);
        }
        courses.set(normalized.externalCourseId, normalized.courseName);
        const key = JSON.stringify([normalized.externalCourseId, normalized.type, normalized.externalId]);
        const previous = items.get(key);
        if (previous) {
            if (previous.title !== normalized.title || previous.endTime.getTime() !== endTime.getTime()) {
                throw new ImportValidationError('BATCH_CONFLICT', 'conflicting items with the same identity', 'id', index);
            }
            skipped++;
        } else {
            items.set(key, normalized);
        }
    }
    return { items: [...items.values()], skipped };
}

async function ensureTronclassIndexes(db) {
    await db.collection('courses').createIndex(
        { owner: 1, source: 1, externalCourseId: 1 },
        { unique: true, partialFilterExpression: { source: 'tronclass', externalCourseId: { $type: 'string' } } },
    );
    await db.collection('tasks').createIndex(
        { owner: 1, source: 1, course_id: 1, type: 1, externalId: 1 },
        { unique: true, partialFilterExpression: { source: 'tronclass', externalId: { $type: 'string' } } },
    );
}

async function importItem(client, db, owner, item) {
    // A duplicate-key error aborts its transaction. Retry outside the transaction
    // so a concurrent insert can be read in a fresh snapshot (bounded retries).
    for (let attempt = 0; ; attempt++) {
        try {
            return await client.withSession(session => session.withTransaction(async () => {
                const now = new Date();
                const courses = db.collection('courses'), tasks = db.collection('tasks');
                const courseKey = { owner, source: 'tronclass', externalCourseId: item.externalCourseId };
                const courseResult = await courses.updateOne(courseKey, {
                    $setOnInsert: { name: item.courseName, createAt: now, updateAt: null },
                    // The same parent write used by task creation/moves makes
                    // imports conflict safely with course deletion transactions.
                    $inc: { _taskRevision: 1 },
                }, { upsert: true, session });
                const course = await courses.findOne(courseKey, { session });
                if (course.name !== item.courseName) {
                    await courses.updateOne({ _id: course._id, owner }, {
                        $set: { name: item.courseName, updateAt: now },
                    }, { session });
                }

                const taskKey = {
                    owner, source: 'tronclass', course_id: course._id,
                    type: item.type, externalId: item.externalId,
                };
                const taskResult = await tasks.updateOne(taskKey, {
                    $setOnInsert: {
                        title: item.title, endTime: item.endTime, description: '', createAt: now, updateAt: null,
                    },
                    $set: { syncedAt: now },
                }, { upsert: true, session });
                let outcome = 'tasksCreated';
                if (!taskResult.upsertedCount) {
                    const task = await tasks.findOne(taskKey, { session });
                    const previousDeadline = task.endTime?.getTime();
                    const nextDeadline = item.endTime.getTime();
                    const changed = task.title !== item.title || previousDeadline !== nextDeadline;
                    outcome = changed ? 'tasksUpdated' : 'tasksUnchanged';
                    if (changed) {
                        const fields = { title: item.title, endTime: item.endTime, updateAt: now };
                        // A later deadline must be eligible for a new reminder.
                        // Update the reminder flag with the deadline in this transaction.
                        if (nextDeadline > previousDeadline) fields.notified = false;
                        await tasks.updateOne(taskKey, { $set: fields }, { session });
                    }
                }
                return { courseCreated: courseResult.upsertedCount === 1, outcome };
            }));
        } catch (error) {
            if (error.code !== 11000 || attempt >= 2) throw error;
        }
    }
}

async function importTronclass(client, databaseName, owner, batch) {
    const result = { coursesCreated: 0, tasksCreated: 0, tasksUpdated: 0, tasksUnchanged: 0, tasksSkipped: batch.skipped };
    if (!batch.items.length) return result;
    const db = client.db(databaseName);
    // Each item commits independently. Counts are accumulated only after a
    // successful commit, including when the driver retries its callback.
    for (const item of batch.items) {
        const imported = await importItem(client, db, owner, item);
        if (imported.courseCreated) result.coursesCreated++;
        result[imported.outcome]++;
    }
    return result;
}

module.exports = { MAX_ITEMS, MAX_BODY_BYTES, ImportValidationError, validateImport, ensureTronclassIndexes, importTronclass };
