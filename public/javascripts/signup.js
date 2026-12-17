const signupForm = document.getElementById('signupForm');

signupForm.addEventListener('submit', async function(event) {
    event.preventDefault();

    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    if (!name) {
        alert('暱稱不能只包含空白，請輸入暱稱');
        return;
    }

    if (!accountValidation.isValidEmail(email)) {
        alert('請輸入有效的電子郵件地址，例如 name@example.com');
        return;
    }

    if (!validatePasswordField()) return;

    const reminderDaysInput = document.getElementById('reminderDays').value;
    const reminderDays = Number(reminderDaysInput);
    if(reminderDaysInput.trim() === '' || !Number.isSafeInteger(reminderDays) || reminderDays < 0 || reminderDays > 7){
        alert("提醒天數必須介於 0 到 7 天");
        return;
    }
    const data = {
        name: name,
        email: email,
        password: password,
        preference: reminderDays
    };

    try{
        const response = await fetch('/signup/',{
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        });

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() :{};

        if(!response.ok){
            alert(result.message || '註冊失敗，請檢查輸入資料');
            return;
        }

        alert('註冊成功！請登入帳號');
        window.location.href = 'login.html';
    }
    catch(error){
        console.error('註冊錯誤:', error);
        alert('目前無法連線到伺服器，請稍後再試');
    }
});
