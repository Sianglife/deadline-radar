
const logoutButton = document.getElementById('logout');

if (logoutButton) {
    logoutButton.addEventListener('click', async function() {
        try {
            const response = await fetch('/logout/', {
                method: 'POST',
                credentials: 'include'
            });

            if (!response.ok) {
                alert('登出失敗，請稍後再試');
                return;
            }

            window.dispatchEvent(new Event('deadline-radar-logout-started'));

            if (typeof BroadcastChannel !== 'undefined') {
                const logoutChannel = new BroadcastChannel('deadline-radar-account');

                logoutChannel.postMessage({
                    type: 'account-changed'
                });

                logoutChannel.close();
            }
            alert('登出成功！');
            window.location.href = 'login.html';

        } catch (error) {
            console.error('登出錯誤：', error);
            alert('目前無法連線到伺服器，請稍後再試');
        }
    });
}
