const express = require('express');
const { client, mongo_db_name } = require('../lib/db');
const requireOrigin = require('../lib/request-origin');
const { MAX_BODY_BYTES, ImportValidationError, validateImport, importTronclass } = require('../lib/tronclass-import');

const router = express.Router();
const importOrigin = requireOrigin(process.env.APP_ORIGIN ??
    (process.env.NODE_ENV === 'production' ? undefined : 'http://localhost:3000'),
    process.env.ALLOW_ORIGIN_LOCAL === 'true');

function requireImportSession(req, res, next) {
    if (req.session?.isLogin !== true || typeof req.session.userId !== 'string' || !req.session.userId.trim()) {
        return res.status(401).json({ error: 'LOGIN_REQUIRED', message: 'please login first' });
    }
    next();
}

router.post('/tronclass', requireImportSession, importOrigin, express.json({ limit: MAX_BODY_BYTES }), async (req, res) => {
    // The preview can bind the write to the account it displayed. API clients may omit the header.
    const expectedAccount = req.headers['x-expected-user-email'];
    if (expectedAccount !== undefined && expectedAccount !== req.session.userId) {
        return res.status(409).json({ message: 'account changed, please reload' });
    }

    try {
        const batch = validateImport(req.body);
        const result = await importTronclass(client, mongo_db_name, req.session.userId, batch);
        return res.json(result);
    } catch (error) {
        if (error instanceof ImportValidationError) return res.status(error.status).json(error.body);
        console.error(error);
        return res.status(500).json({ error: 'IMPORT_FAILED', message: 'ServerError', partialImportPossible: true });
    }
});

// Keep parser failures in the import JSON contract, without exposing the body
// or parser exception. Other APIs retain their existing parser/error behavior.
router.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') {
        return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'payload must not exceed 256 KiB' });
    }
    if (error.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'INVALID_JSON', message: 'invalid JSON' });
    }
    if (error.status === 415) {
        return res.status(415).json({ error: 'UNSUPPORTED_ENCODING', message: 'unsupported JSON encoding' });
    }
    next(error);
});

module.exports = router;
