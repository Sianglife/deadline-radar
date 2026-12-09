const logoutButton = document.getElementById('logout');

if (logoutButton) {
    logoutButton.addEventListener('click', async function() {
        alert("還未完成");
        window.location.href = 'login.html';
    });
}