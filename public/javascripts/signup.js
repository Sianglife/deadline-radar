const signupForm = document.getElementById('signupForm');

signupForm.addEventListener('submit', function(event) {
    event.preventDefault();

    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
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

    alert("待完成");
});