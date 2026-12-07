function auth(req, res, next) {
    if (req.session.isLogin) {
        next();
    } else {
        res.status(403).json({
            message: 'please login first'
        });
    }
}

module.exports = auth;