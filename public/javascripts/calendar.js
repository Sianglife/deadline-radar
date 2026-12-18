const monthYear = document.getElementById('monthYear');
const calendarDays = document.getElementById('calendarDays');

let currentDate = new Date(taskTime.toInput(new Date()).slice(0, 10) + 'T00:00:00');
let tasksByDate = new Map();
let selectedDate = null;
let accountSessionValid = true;

const taskTypeLabels = {
    homework: '作業',
    test: '考試'
};

function clearCalendarSession() {
    accountSessionValid = false;
    if (tasksByDate.size > 0) {
        tasksByDate.clear();
        updateVisibleTaskLabels();
    }
    document.getElementById('calendarTaskError')?.remove();
}

function invalidateCalendar({ loginRequired = false } = {}) {
    if (!accountSessionValid) return;
    clearCalendarSession();

    if (loginRequired) {
        alert('登入已過期，請重新登入');
        window.location.href = 'login.html';
        return;
    }
    alert('登入帳號已變更，請重新載入頁面');
}

window.addEventListener('deadline-radar-logout-started', clearCalendarSession);

if (typeof BroadcastChannel !== 'undefined') {
    const calendarAccountChannel = new BroadcastChannel('deadline-radar-account');
    calendarAccountChannel.addEventListener('message', (event) => {
        if (event.data?.type === 'account-changed') {
            invalidateCalendar();
        }
    });
}

function hasActiveCalendarSession(response) {
    if (response.status === 401 || response.status === 403 || response.status === 409) {
        invalidateCalendar({ loginRequired: response.status !== 409 });
    }
    return accountSessionValid;
}

async function loadCalendarTasks() {
    try {
        const userResponse = await fetch('/user', {
            credentials: 'include'
        });

        if (!hasActiveCalendarSession(userResponse)) return;
        if (!userResponse.ok) {
            throw new Error('無法取得登入帳號。');
        }

        const { userData } = await userResponse.json();
        if (!accountSessionValid) return;

        if (!userData?.email) {
            throw new Error('無法取得目前登入帳號。');
        }

        const taskResponse = await fetch('/task/', {
            credentials: 'include',
            headers: {
                'X-Expected-User-Email': userData.email
            }
        });

        if (!hasActiveCalendarSession(taskResponse)) return;
        if (!taskResponse.ok) {
            throw new Error('目前無法載入任務。');
        }

        const result = await taskResponse.json();
        if (!accountSessionValid) return;
        const tasks = Array.isArray(result.tasks) ? result.tasks : [];

        tasksByDate = new Map();

        tasks.forEach((task) => {
            if (!task.endTime || !task.title ||
                !Object.hasOwn(taskTypeLabels, task.type)) {
                return;
            }

            let dateKey;

            try {
                dateKey = taskTime.toInput(task.endTime).slice(0, 10);
            } catch {
                return;
            }

            if (!tasksByDate.has(dateKey)) {
                tasksByDate.set(dateKey, []);
            }

            tasksByDate.get(dateKey).push(task);
        });

        updateVisibleTaskLabels();
    } catch (error) {
        if (!accountSessionValid) return;
        console.error('載入行事曆任務失敗：', error);
        showTaskLoadError(error.message);
    }
}

function showTaskLoadError(message) {
    let errorMessage = document.getElementById('calendarTaskError');

    if (!errorMessage) {
        errorMessage = document.createElement('p');
        errorMessage.id = 'calendarTaskError';
        errorMessage.setAttribute('role', 'alert');
        errorMessage.style.color = '#B42318';
        calendarDays.before(errorMessage);
    }

    errorMessage.textContent = `任務載入失敗：${message}`;
}

function updateDayTaskLabels(dayBox) {
    dayBox.querySelectorAll('.calendar-task').forEach((label) => label.remove());

    const dateKey = dayBox.dataset.date;
    const dayTasks = tasksByDate.get(dateKey) || [];
    const taskDescriptions = [];

    dayTasks.forEach((task) => {
        const taskLabel = document.createElement('div');

        taskLabel.classList.add(
            'calendar-task',
            `calendar-task-${task.type}`
        );

        taskLabel.textContent = task.title;
        taskLabel.title = `${taskTypeLabels[task.type]}：${task.title}`;
        taskDescriptions.push(taskLabel.title);

        dayBox.appendChild(taskLabel);
    });

    const [year, month, day] = dateKey.split('-').map(Number);
    const dateLabel = `${year}年${month}月${day}日`;
    dayBox.setAttribute('aria-label', dayTasks.length > 0
        ? `${dateLabel}，${dayTasks.length} 項任務`
        : dateLabel);

    const descriptionId = `calendar-task-description-${dateKey}`;
    document.getElementById(descriptionId)?.remove();
    if (taskDescriptions.length === 0) {
        dayBox.removeAttribute('aria-describedby');
        return;
    }

    const taskDescription = document.createElement('span');
    taskDescription.id = descriptionId;
    taskDescription.hidden = true;
    taskDescription.textContent = taskDescriptions.join('。');
    dayBox.appendChild(taskDescription);
    dayBox.setAttribute('aria-describedby', descriptionId);
}

function updateVisibleTaskLabels() {
    calendarDays.querySelectorAll('[data-date]').forEach(updateDayTaskLabels);
}

function updateMonth() {
    const today = new Date(taskTime.toInput(new Date()).slice(0, 10) + 'T00:00:00');
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();

    monthYear.textContent = `${year} 年 ${month + 1} 月`;

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    calendarDays.replaceChildren();

    for (let i = 0; i < firstDay; i++) {
        const emptyDay = document.createElement('div');
        emptyDay.classList.add('empty-day');
        calendarDays.appendChild(emptyDay);
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const dayBox = document.createElement('div');

        const dateKey = [
            year,
            String(month + 1).padStart(2, '0'),
            String(day).padStart(2, '0')
        ].join('-');

        const dateNumber = document.createElement('span');
        dateNumber.classList.add('calendar-date-number');
        dateNumber.textContent = day;

        dayBox.appendChild(dateNumber);
        dayBox.tabIndex = 0;
        dayBox.setAttribute('role', 'button');
        dayBox.dataset.date = dateKey;

        dayBox.addEventListener('click', function () {
            document.querySelectorAll(
                '.calendar-days .selected'
            ).forEach((box) => box.classList.remove('selected'));

            dayBox.classList.add('selected');
            selectedDate = dateKey;
        });

        dayBox.addEventListener('keydown', function (event) {
            let offset = 0;

            if (event.key === 'ArrowLeft') offset = -1;
            else if (event.key === 'ArrowRight') offset = 1;
            else if (event.key === 'ArrowUp') offset = -7;
            else if (event.key === 'ArrowDown') offset = 7;
            else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                dayBox.click();
                return;
            } else {
                return;
            }

            event.preventDefault();

            const targetDate = new Date(year, month, day + offset);

            if (
                targetDate.getMonth() !== currentDate.getMonth() ||
                targetDate.getFullYear() !== currentDate.getFullYear()
            ) {
                currentDate = new Date(
                    targetDate.getFullYear(),
                    targetDate.getMonth(),
                    1
                );
                updateMonth();
            }

            const targetDateText = [
                targetDate.getFullYear(),
                String(targetDate.getMonth() + 1).padStart(2, '0'),
                String(targetDate.getDate()).padStart(2, '0')
            ].join('-');

            document.querySelector(
                `[data-date="${targetDateText}"]`
            )?.focus();
        });

        if (
            day === today.getDate() &&
            month === today.getMonth() &&
            year === today.getFullYear()
        ) {
            dayBox.classList.add('today');
        }

        if (selectedDate === dateKey) {
            dayBox.classList.add('selected');
        }

        updateDayTaskLabels(dayBox);
        calendarDays.appendChild(dayBox);
    }

    for (let i = firstDay + daysInMonth; i < 42; i++) {
        const emptyDay = document.createElement('div');
        emptyDay.classList.add('empty-day');
        calendarDays.appendChild(emptyDay);
    }
}

document.getElementById('prevMonth').addEventListener('click', function () {
    currentDate = new Date(
        currentDate.getFullYear(),
        currentDate.getMonth() - 1,
        1
    );
    updateMonth();
});

document.getElementById('nextMonth').addEventListener('click', function () {
    currentDate = new Date(
        currentDate.getFullYear(),
        currentDate.getMonth() + 1,
        1
    );
    updateMonth();
});

updateMonth();
loadCalendarTasks();
