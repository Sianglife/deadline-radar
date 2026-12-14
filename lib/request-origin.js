function requireOrigin(expectedOrigin, allowLocalOrigin = false) {
    const allowedOrigins = new Set();
    try {
        const url = new URL(expectedOrigin);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
            url.pathname === '/' && !url.search && !url.hash) {
            allowedOrigins.add(url.origin);
        }
    } catch {
        // Missing or invalid APP_ORIGIN must never be accepted as a source.
    }
    if (allowLocalOrigin) allowedOrigins.add('http://localhost:3000');

    return (req, res, next) => {
        let source = req.headers.origin;
        // A present but untrusted Origin cannot fall back to a trusted Referer.
        if (source === undefined) {
            try {
                const referer = new URL(req.headers.referer);
                if (['http:', 'https:'].includes(referer.protocol) && !referer.username && !referer.password) {
                    source = referer.origin;
                }
            } catch {
                // Missing or invalid source information is rejected below.
            }
        }

        if (!allowedOrigins.has(source)) {
            return res.status(403).json({ message: 'invalid request origin' });
        }
        next();
    };
}

module.exports = requireOrigin;
