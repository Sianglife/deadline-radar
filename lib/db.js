const { MongoClient } = require('mongodb');
const mongo_uri = process.env.MONGO_URI ?? '';

const client = new MongoClient(mongo_uri);

module.exports = client;