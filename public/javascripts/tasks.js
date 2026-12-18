let editingTask = null;
let reminderDays = 3;
let courses = [];
let isLoadingCourses = false;
let isLoadingTasks = false;
let isSavingTask = false;
let currentUserEmail = '';
let accountSessionValid = true;
let isLoggingOut = false;

function setTaskFormSwitchingDisabled(disabled) {
    addTaskButton.disabled = disabled;
    cancelTaskButton.disabled = disabled;

    [homeworkList, testList].forEach((list) => {
        list.querySelectorAll('.editTaskButton').forEach((button) => {
            button.disabled = disabled;
        });
    });
}

const courseLoadError = document.getElementById('courseLoadError');
const taskLoadError = document.getElementById('taskLoadError');
const retryCoursesButton = document.getElementById('retryCoursesButton');
const retryTasksButton = document.getElementById('retryTasksButton');
const taskTypeLabels = { homework: '作業', test: '考試' };
const addTaskButton = document.getElementById('addTaskButton');
const taskForm = document.getElementById('taskForm');
const cancelTaskButton = document.getElementById('cancelTaskButton');
const saveTaskButton = document.getElementById('saveTaskButton');

const taskTitle = document.getElementById('taskTitle');
const taskCourse = document.getElementById('taskCourse');
const newCourseGroup = document.getElementById('newCourseGroup');
const newCourseName = document.getElementById('newCourseName');
const taskType = document.getElementById('taskType');
const taskDeadline = document.getElementById('taskDeadline');
const taskDescription = document.getElementById('taskDescription');
const homeworkList = document.getElementById('homeworkList');
const testList = document.getElementById('testList');

function invalidateTaskPage({ loginRequired = false } = {}) {
    if (!accountSessionValid) return;
    accountSessionValid = false;
    currentUserEmail = '';
    courses = [];
    editingTask = null;

    setTaskFormSwitchingDisabled(true);
    saveTaskButton.disabled = true;
    retryCoursesButton.disabled = true;
    retryTasksButton.disabled = true;
    courseLoadError.style.display = 'none';
    taskLoadError.style.display = 'none';
    taskForm.reset();
    taskForm.style.display = 'none';
    newCourseGroup.style.display = 'none';
    taskCourse.replaceChildren();
    homeworkList.replaceChildren();
    testList.replaceChildren();

    if (loginRequired) {
        alert('登入已過期，請重新登入');
        window.location.href = 'login.html';
        return;
    }
    alert('登入帳號已變更，請重新載入頁面');
}

window.addEventListener('deadline-radar-logout-started', () => {
    isLoggingOut = true;
});

if (typeof BroadcastChannel !== 'undefined') {
    const taskAccountChannel = new BroadcastChannel('deadline-radar-account');
    taskAccountChannel.addEventListener('message', (event) => {
        if (event.data?.type === 'account-changed' && !isLoggingOut) {
            invalidateTaskPage();
        }
    });
}

async function requestJson(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        credentials: 'include',
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(currentUserEmail ? { 'X-Expected-User-Email': currentUserEmail } : {}),
            ...options.headers
        }
    });

    if (accountSessionValid && (response.status === 401 || response.status === 403 || response.status === 409)) {
        invalidateTaskPage({ loginRequired: response.status !== 409 });
    }

    const contentType = response.headers.get('content-type') || '';
    const result = contentType.includes('application/json')
        ? await response.json()
        : {};

    if (!accountSessionValid) {
        throw new Error('任務頁的登入狀態已失效');
    }

    if (!response.ok) {
        throw new Error(
            result.detail || result.message || '目前無法完成請求，請稍後再試。'
        );
    }

    return result;
}

async function loadCourses() {
    if (!accountSessionValid || isLoadingCourses) return;

    isLoadingCourses = true;
    retryCoursesButton.disabled = true;

    try {
        if (!currentUserEmail) {
            const { userData } = await requestJson('/user');
            if (!userData?.email) {
                throw new Error('無法取得目前登入帳號，請重新載入。');
            }
            const preference = userData.preference;
            if (!Number.isSafeInteger(preference) || preference < 0 || preference > 7) {
                throw new Error('無法取得有效的提醒天數，請重新載入');
            }
            currentUserEmail = userData.email;
            reminderDays = preference;
        }

        const result = await requestJson('/course/');
        courses = Array.isArray(result.courses) ? result.courses : [];

        taskCourse.replaceChildren();

        const emptyOption = document.createElement('option');
        emptyOption.value = '';
        emptyOption.textContent = '請選擇課程';
        taskCourse.appendChild(emptyOption);

        courses.forEach((course) => {
            const option = document.createElement('option');
            option.value = String(course._id);
            option.textContent = course.name;
            taskCourse.appendChild(option);
        });

        const addOption = document.createElement('option');
        addOption.value = '__add_course__';
        addOption.textContent = '＋ 新增課程';
        taskCourse.appendChild(addOption);

        courseLoadError.style.display = 'none';
        addTaskButton.disabled = false;
    } catch (error) {
        if (!accountSessionValid) return;
        courseLoadError.style.display = 'block';
        console.error('載入課程失敗：', error);
    } finally {
        isLoadingCourses = false;
        retryCoursesButton.disabled = !accountSessionValid;
    }
}

async function loadTasks() {
    if (!accountSessionValid || !currentUserEmail || isLoadingTasks) return;

    isLoadingTasks = true;
    retryTasksButton.disabled = true;

    try {
        const result = await requestJson('/task/');
        const tasks = Array.isArray(result.tasks) ? result.tasks : [];

        homeworkList.replaceChildren();
        testList.replaceChildren();

        tasks.forEach((task) => {
            const course = courses.find(
                (item) => String(item._id) === String(task.course_id)
            );

            displayTask({
                ...task,
                task_id: String(task._id),
                course: course ? course.name : '未知課程',
                deadline: task.endTime
            });
        });

        taskLoadError.style.display = 'none';
    } catch (error) {
        if (!accountSessionValid) return;
        taskLoadError.style.display = 'block';
        console.error('載入任務失敗：', error);
    } finally {
        isLoadingTasks = false;
        retryTasksButton.disabled = !accountSessionValid;
    }
}

addTaskButton.addEventListener('click', function(){
    if (addTaskButton.disabled) return;
    taskForm.style.display = "block";
    taskForm.reset();
    editingTask = null;
    newCourseGroup.style.display = "none";
});

cancelTaskButton.addEventListener('click', function(){
    if (cancelTaskButton.disabled) return;
    taskForm.style.display = "none";
    taskForm.reset();
    editingTask = null;
    newCourseGroup.style.display = "none";
});

taskCourse.addEventListener('change', function(){
    if(taskCourse.value === "__add_course__"){
        newCourseGroup.style.display = "flex";
    }
    else{
        newCourseGroup.style.display = "none";
    }
});

async function addCourse(courseName) {
    if (!accountSessionValid || !currentUserEmail) return;
    const normalizedName = courseName.trim();

    if (!normalizedName) {
        alert('請輸入課程名稱');
        return;
    }

    const existingCourse = courses.find(
        (course) => course.name === normalizedName
    );

    if (existingCourse) {
        alert('課程已存在');
        taskCourse.value = String(existingCourse._id);
        return;
    }

    try {
        const result = await requestJson('/course/new/', {
            method: 'POST',
            body: JSON.stringify({
                course_name: normalizedName,
                expected_user_email: currentUserEmail
            })
        });

        if (!result.course_id) {
            throw new Error('新增課程成功，但沒有取得課程 ID。');
        }

        const newCourse = {
            _id: String(result.course_id),
            name: normalizedName
        };

        courses.push(newCourse);

        const option = document.createElement('option');
        option.value = newCourse._id;
        option.textContent = newCourse.name;

        taskCourse.insertBefore(option, taskCourse.lastElementChild);
        taskCourse.value = newCourse._id;

        newCourseGroup.style.display = 'none';
        newCourseName.value = '';
    } catch (error) {
        if (accountSessionValid) alert(error.message || '新增課程失敗，請稍後再試。');
    }
}

newCourseName.addEventListener('change', async function(){
    const courseName = newCourseName.value.trim();

    if (courseName === "") {
        return;
    }

    await addCourse(courseName);
});

function calculateRemainingDays(deadline) {
    return taskTime.remainingDays(deadline);
}

function displayTask(task){
    const taskItem = document.createElement('div');
    taskItem.classList.add('task-item');
    taskItem.taskData = task;

    const taskHeader = document.createElement('div');
    taskHeader.classList.add('task-header');

    const taskTitleText = document.createElement('h3');
    taskTitleText.textContent = task.title;

    const taskTypeText = document.createElement('span');
    taskTypeText.classList.add('task-type');
    taskTypeText.textContent = taskTypeLabels[task.type];

    taskHeader.appendChild(taskTitleText);
    taskHeader.appendChild(taskTypeText);

    const courseText = document.createElement('p');
    courseText.textContent = `課程: ${task.course}`;

    const deadlineText = document.createElement('p');
    deadlineText.textContent = `截止日期: ${taskTime.format(task.deadline)}（台灣時間）`;

    const remainingDaysText = document.createElement('p');
    remainingDaysText.classList.add('remainingDays');

    const descriptionText = document.createElement('p');
    descriptionText.classList.add('task-description');
    descriptionText.textContent = `描述: ${task.description}`;

    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.classList.add('editTaskButton');
    editButton.textContent = `修改`;

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.classList.add('deleteTaskButton');
    deleteButton.textContent = `刪除`;

    taskItem.appendChild(taskHeader);
    taskItem.appendChild(courseText);
    taskItem.appendChild(deadlineText);
    taskItem.appendChild(remainingDaysText);
    taskItem.appendChild(descriptionText);
    taskItem.appendChild(editButton);
    taskItem.appendChild(deleteButton);

    const remainingDays = calculateRemainingDays(task.deadline);
    const remainingDaysElement = taskItem.querySelector(".remainingDays");

    if (remainingDays > reminderDays) {
        remainingDaysElement.textContent = `還有 ${remainingDays} 天`;
        remainingDaysElement.style.color = "green";
    }
    else if (remainingDays >= 0) {
        if(remainingDays === 0 && new Date(task.deadline) <= new Date()){
            remainingDaysElement.textContent = "今天已逾期";
        }
        else if(remainingDays === 0){
            remainingDaysElement.textContent = "今天截止";
        }
        else{
            remainingDaysElement.textContent = `還有 ${remainingDays} 天`;
        }
        remainingDaysElement.style.color = "red";
    }
    else {
        remainingDaysElement.textContent = `已逾期 ${Math.abs(remainingDays)} 天`;
        remainingDaysElement.style.color = "red";
    }

    if (task.type === 'homework'){
        homeworkList.appendChild(taskItem);
        sortTasks(homeworkList);
    }
    else{
        testList.appendChild(taskItem);
        sortTasks(testList);
    }
    const editTaskButton = taskItem.querySelector(".editTaskButton");
    editTaskButton.addEventListener("click", function() {
        if (!accountSessionValid || editTaskButton.disabled) return;
        editingTask = taskItem;

        taskTitle.value = taskItem.taskData.title;
        taskCourse.value = taskItem.taskData.course_id;
        taskType.value = taskItem.taskData.type;
        taskDeadline.value = taskTime.toInput(taskItem.taskData.deadline);
        taskDescription.value = taskItem.taskData.description;

        taskForm.style.display = "block";
        taskForm.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    });
    const deleteTaskButton = taskItem.querySelector(".deleteTaskButton");
    deleteTaskButton.addEventListener("click", async function() {
        if (!accountSessionValid || !currentUserEmail) return;
        const taskId = taskItem.taskData.task_id || taskItem.taskData._id;

        if (!taskId) {
            alert('找不到任務 ID，無法刪除。');
            return;
        }

        try {
            await requestJson('/task/', {
                method: 'DELETE',
                body: JSON.stringify({
                    task_id: String(taskId)
                })
            });

            taskItem.remove();
        } catch (error) {
            if (accountSessionValid) alert(error.message || '刪除任務失敗，請稍後再試。');
        }
    });
}

function sortTasks(list) {
    const tasks = Array.from(list.querySelectorAll(".task-item"));

    tasks.sort(function(a, b) {
        return new Date(a.taskData.deadline) - new Date(b.taskData.deadline);
    });
    tasks.forEach(function(task) {
        list.appendChild(task);
    });
}

taskForm.addEventListener('submit',async function(event){
    event.preventDefault();
    if (!accountSessionValid || !currentUserEmail || isSavingTask) return;
    const title = taskTitle.value.trim();
    const course = taskCourse.value;
    const type = taskType.value;
    const description = taskDescription.value;

    if(title === ""){
        alert("請輸入任務名稱");
        return;
    }

    if(course === "" || course === "__add_course__"){
        alert("請選擇有效的課程");
        return;
    }

    let deadline;
    try {
        deadline = taskTime.toEndTime(taskDeadline.value);
    } catch (error) {
        alert(error.message);
        return;
    }

    if (!Object.hasOwn(taskTypeLabels, type)) {
        alert('請選擇有效的任務類型');
        return;
    }

    const taskBeingEdited = editingTask;
    isSavingTask = true;
    saveTaskButton.disabled = true;

    if (!taskBeingEdited) {
        setTaskFormSwitchingDisabled(true);
    }

    const selectedCourse = courses.find(
        (item) => String(item._id) === String(course)
    );

    if (!selectedCourse) {
        alert('找不到所選課程，請重新選擇。');
        isSavingTask = false;
        saveTaskButton.disabled = false;
        if (!taskBeingEdited) {
            setTaskFormSwitchingDisabled(false);
        }
        return;
    }

    const task = {
        title: title,
        course: selectedCourse.name,
        course_id: String(selectedCourse._id),
        type: type,
        deadline: deadline,
        endTime: deadline,
        description: description
    };

    try {
        if (taskBeingEdited) {
            const taskId = taskBeingEdited.taskData.task_id ||
                taskBeingEdited.taskData._id;

            if (!taskId) {
                throw new Error('找不到任務 ID，無法編輯。');
            }

            await requestJson('/task/', {
                method: 'PATCH',
                body: JSON.stringify({
                    task_id: String(taskId),
                    title: task.title,
                    endTime: task.endTime,
                    course_id: task.course_id,
                    description: task.description,
                    type: task.type
                })
            });

            task.task_id = String(taskId);
        } else {
            const result = await requestJson('/task/add', {
                method: 'POST',
                body: JSON.stringify({
                    title: task.title,
                    endTime: task.endTime,
                    course_id: task.course_id,
                    description: task.description,
                    type: task.type
                })
            });

            if (!result.task_id) {
                throw new Error('新增任務成功，但沒有取得任務 ID。');
            }

            task.task_id = String(result.task_id);
        }
    } catch (error) {
        isSavingTask = false;
        if (!accountSessionValid) return;
        alert(error.message || '儲存任務失敗，請稍後再試。');
        saveTaskButton.disabled = false;
        if (!taskBeingEdited) {
            setTaskFormSwitchingDisabled(false);
        }
        return;
    }

    const shouldResetForm = editingTask === taskBeingEdited;

    if (taskBeingEdited) {
        taskBeingEdited.taskData = task;
        taskBeingEdited.querySelector("h3").textContent = task.title;
        taskBeingEdited.querySelectorAll("p")[0].textContent = `課程: ${task.course}`;
        taskBeingEdited.querySelector(".task-type").textContent = taskTypeLabels[task.type];
        taskBeingEdited.querySelectorAll("p")[1].textContent = `截止日期: ${taskTime.format(task.deadline)}（台灣時間）`;
        const remainingDays = calculateRemainingDays(task.deadline);
        const remainingDaysElement = taskBeingEdited.querySelector(".remainingDays");

        if (remainingDays > reminderDays) {
            remainingDaysElement.textContent = `還有 ${remainingDays} 天`;
            remainingDaysElement.style.color = "green";
        }
        else if (remainingDays >= 0) {
            if(remainingDays === 0 && new Date(task.deadline) <= new Date()){
                remainingDaysElement.textContent = "今天已逾期";
            }
            else if(remainingDays === 0){
                remainingDaysElement.textContent = "今天截止";
            }
            else{
                remainingDaysElement.textContent = `還有 ${remainingDays} 天`;
            }
            remainingDaysElement.style.color = "red";
        }
        else {
            remainingDaysElement.textContent = `已逾期 ${Math.abs(remainingDays)} 天`;
            remainingDaysElement.style.color = "red";
        }
        taskBeingEdited.querySelector(".task-description").textContent = `描述: ${task.description}`;

        taskBeingEdited.remove();

        if (task.type === 'homework'){
            homeworkList.appendChild(taskBeingEdited);
            sortTasks(homeworkList);
        }
        else{
            testList.appendChild(taskBeingEdited);
            sortTasks(testList);
        }

        if (editingTask === taskBeingEdited) {
            editingTask = null;
        }
    }
    else {
        displayTask(task);
    }

    if (shouldResetForm) {
        taskForm.reset();
        newCourseGroup.style.display = "none";
        taskCourse.value = "";
    }

    isSavingTask = false;
    saveTaskButton.disabled = false;

    if (!taskBeingEdited) {
        setTaskFormSwitchingDisabled(false);
    }
});
retryCoursesButton.addEventListener('click', initializeTaskPage);
retryTasksButton.addEventListener('click', loadTasks);

async function initializeTaskPage() {
    await loadCourses();

    if (courseLoadError.style.display === 'none') {
        await loadTasks();
    }
}

addTaskButton.disabled = true;
initializeTaskPage();
