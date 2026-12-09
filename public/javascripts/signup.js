const signupForm = document.getElementById('signupForm');

signupForm.addEventListener('submit', function(event) {
    event.preventDefault();

    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const reminderDays = Number(document.getElementById('reminderDays').value);
    const data = {
        name: name,
        email: email,
        password: password,
        preference: reminderDays
    };

    console.log("註冊表單已送出");
    console.log("準備傳送的資料:", data);
    console.log("暱稱:", name);
    console.log("Email:", email);
    console.log("提醒天數:", reminderDays);

    alert("待完成");
});