const loginForm = document.getElementById('loginForm');

loginForm.addEventListener('submit', function(event){
    event.preventDefault();

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    const data = {
        email: email,
        password: password
    };

    alert("待完成");
});