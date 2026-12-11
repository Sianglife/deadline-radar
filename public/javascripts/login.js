const loginForm = document.getElementById('loginForm');

loginForm.addEventListener('submit', function(event){
    event.preventDefault();

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    if (!accountValidation.isValidEmail(email)) {
        alert('請輸入有效的電子郵件地址，例如 name@example.com');
        return;
    }

    const passwordError = accountValidation.passwordError(password);
    if (passwordError) {
        alert(passwordError);
        return;
    }

    const data = {
        email: email,
        password: password
    };

    alert("待完成");
});