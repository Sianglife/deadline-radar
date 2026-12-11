// Both account forms use the same inline password feedback.
const validatePasswordField = (() => {
    const input = document.getElementById('password');
    const error = document.getElementById('passwordError');

    function renderError() {
        const message = accountValidation.passwordError(input.value);
        error.textContent = message;
        error.hidden = !message;
        if (message) {
            input.setAttribute('aria-invalid', 'true');
        } else {
            input.removeAttribute('aria-invalid');
        }
        return !message;
    }

    input.addEventListener('input', () => {
        // Keep the initial form quiet; after a failed submit, update feedback as the user edits.
        if (!error.hidden) renderError();
    });

    return () => {
        const valid = renderError();
        if (!valid) input.focus();
        return valid;
    };
})();
