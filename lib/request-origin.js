function requireOrigin(expectedOrigin) {
    let allowedOrigin;
    try {
        const url = new URL(expectedOrigin);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
            url.pathname === '/' && !url.search && !url.hash) {
            allowedOrigin = url.origin;
        }
    } catch {
        // Missing or invalid configuration must not bypass the source check.
    }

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

        if (!allowedOrigin || source !== allowedOrigin) {
            return res.status(403).json({ message: 'invalid request origin' });
        }
        next();
    };
}

module.exports = requireOrigin;
