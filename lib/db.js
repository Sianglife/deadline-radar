const { MongoClient } = require('mongodb');
const mongo_uri = process.env.MONGO_URI ?? '';
const mongo_db_name = process.env.MONGO_DB_NAME ?? 'deadline_radar';

const client = new MongoClient(mongo_uri);

(async () => {
  await client.db(mongo_db_name)
    .collection('users')
    .createIndex({ email: 1 }, { unique: true });
})();

module.exports = {
    client: client,
    mongo_db_name: mongo_db_name
};