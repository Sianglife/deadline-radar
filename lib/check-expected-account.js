function checkExpectedAccount(req, res, next) {
    const expected = req.headers['x-expected-user-email'];
    if (expected !== undefined && expected !== req.session.userId) {
        return res.status(409).json({ message: 'account changed, please reload' });
    }
    next();
}

module.exports = checkExpectedAccount;
