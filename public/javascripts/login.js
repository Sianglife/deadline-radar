const loginForm = document.getElementById('loginForm');

loginForm.addEventListener('submit', async function(event){
    event.preventDefault();

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    if (!accountValidation.isValidEmail(email)) {
        alert('請輸入有效的電子郵件地址，例如 name@example.com');
        return;
    }

    if (!validatePasswordField()) return;

    const data = {
        email: email,
        password: password
    };

    try{
        const response = await fetch('/login/',{
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(data)
        });

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : {};

        if(!response.ok){
            alert(result.detail || result.message || '登入失敗，請檢查帳號或密碼');
            return;
        }

        if (typeof BroadcastChannel !== 'undefined') {
            const loginChannel = new BroadcastChannel('deadline-radar-account');

            loginChannel.postMessage({
                type: 'account-changed'
            });

            loginChannel.close();
        }

        window.location.href = 'index.html';
    }
    catch(error){
        console.error('登入錯誤:', error);
        alert('目前無法連線到伺服器，請稍後再試');
    }
});
