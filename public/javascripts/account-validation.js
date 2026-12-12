// Basic address syntax only: no DNS lookup or verification email.
const accountValidation = (() => {
    const localPart = "[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+";
    const domainLabel = '[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?';
    const emailPattern = new RegExp('^' + localPart + '@' + domainLabel + '(?:\\.' + domainLabel + ')+$');

    return {
        isValidEmail(email) {
            return typeof email === 'string' && emailPattern.test(email);
        },
        passwordError(password) {
            if (!password.trim()) return '密碼不能只包含空白，請輸入密碼';
            if (new TextEncoder().encode(password).length > 72) {
                return '密碼最多 72 bytes；中文與表情符號會占用較多空間。';
            }
            return '';
        },
    };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = accountValidation;
}
