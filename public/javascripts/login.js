const loginForm = document.getElementById('loginForm');

loginForm.addEventListener('submit', function(event){
    event.preventDefault();

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    const data = {
        email: email,
        password: password
    };

    console.log("登入表單已送出");
    console.log("準備傳送的資料:", data);
    console.log("Email:", email);

    alert("待完成");
});