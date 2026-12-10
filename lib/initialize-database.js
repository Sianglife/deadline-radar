async function initializeDatabase(client, databaseName) {
    await client.connect();
    const db = client.db(databaseName);
    await db.command({ ping: 1 });
    await db.collection('users').createIndex({ email: 1 }, { unique: true });

    // MongoDB's built-in unique _id index protects the fixed control record.
    await db.collection('notify-history').createIndexes([
        {
            name: 'notify_batch_date_unique',
            key: { batchDate: 1 },
            unique: true,
            partialFilterExpression: { kind: 'batch' },
        },
        {
            name: 'notify_recipient_date_user_unique',
            key: { batchDate: 1, userId: 1 },
            unique: true,
            partialFilterExpression: { kind: 'recipient' },
        },
        {
            name: 'notify_batch_status',
            key: { batchId: 1, status: 1 },
            partialFilterExpression: { kind: 'recipient' },
        },
    ]);
    return db;
}

module.exports = { initializeDatabase };
