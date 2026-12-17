let userDataLoaded = false;
let isSavingProfile = false;
let originalUserName = '';
let originalReminderDays = 0;
let originalUserEmail = '';
let accountSessionValid = true;
let isLoggingOut = false;

window.addEventListener('deadline-radar-logout-started', () => {
    isLoggingOut = true;
});

const accountChannel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('deadline-radar-account')
    : null;

if (accountChannel) {
    accountChannel.addEventListener('message', (event) => {
        if (event.data?.type === 'account-changed' && !isLoggingOut) {
            invalidateSettings();
        }
    });
}

const userNameInput = document.getElementById('userName');
const reminderDaysInput = document.getElementById('reminderDays');
const saveProfileButton = document.getElementById('saveProfileButton');
const retryUserDataButton = document.getElementById('retryUserDataButton');
const userNameStatus = document.getElementById('userNameStatus');
const reminderDaysStatus = document.getElementById('reminderDaysStatus');

function invalidateSettings({ loginRequired = false } = {}) {
    if (!accountSessionValid) return;
    accountSessionValid = false;
    retryUserDataButton.hidden = true;
    retryUserDataButton.disabled = true;
    userNameInput.value = '';
    document.getElementById('userEmail').value = '';
    reminderDaysInput.value = '';
    userNameStatus.textContent = '';
    reminderDaysStatus.textContent = '';
    originalUserName = '';
    originalUserEmail = '';
    originalReminderDays = 0;
    userDataLoaded = false;
    coursesLoaded = false;
    courseRequestVersion++;

    userNameInput.disabled = true;
    reminderDaysInput.disabled = true;
    saveProfileButton.disabled = true;

    newCourseName.disabled = true;
    addCourseButton.disabled = true;
    retryCoursesButton.disabled = true;
    retryCoursesButton.hidden = true;

    newCourseName.value = '';
    courseList.replaceChildren();

    if (loginRequired) {
        alert('登入已過期，請重新登入');
        window.location.href = 'login.html';
        return;
    }

    alert('登入帳號已變更，請重新載入頁面');
}

function hasActiveSettingsSession(response) {
    if (response.status === 401 || response.status === 403) {
        invalidateSettings({ loginRequired: true });
    }
    return accountSessionValid;
}

function setProfileStatus(field, message) {
    const statusElement = field === 'name'
        ? userNameStatus
        : reminderDaysStatus;

    statusElement.textContent = message;
}

async function verifyProfileData() {
    const response = await fetch('/user', {
        method: 'GET',
        credentials: 'include'
    });

    if (!hasActiveSettingsSession(response)) return null;

    if (!response.ok) {
        throw new Error('無法確認個人資料');
    }

    const contentType = response.headers.get('content-type') || '';
    const result = contentType.includes('application/json')
        ? await response.json()
        : {};

    if (!accountSessionValid) return null;

    if (!result.userData) {
        throw new Error('使用者資料格式錯誤');
    }

    if (result.userData.email !== originalUserEmail) {
        invalidateSettings();
        return null;
    }

    return result.userData;
}

async function saveProfileField(field, value, endpoint, body) {
    if (!accountSessionValid) {
        return;
    }
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(body)
        });

        if (!hasActiveSettingsSession(response)) return;

        if (response.status === 409) {
            invalidateSettings();
            setProfileStatus(field, '帳號已變更，請重新載入');
            return;
        }

        if (response.ok) {
            if (field === 'name') {
                originalUserName = value;
            } else {
                originalReminderDays = value;
            }

            setProfileStatus(field, '儲存成功');
            return;
        }
    } catch (error) {
        console.error(`${field} 儲存請求發生錯誤：`, error);
    }

    if (!accountSessionValid) return;
    try {
        const userData = await verifyProfileData();
        if (!userData) return;
        const actualValue = field === 'name'
            ? userData.name
            : Number(userData.preference);

        if (actualValue === value) {
            if (field === 'name') {
                originalUserName = value;
            } else {
                originalReminderDays = value;
            }

            setProfileStatus(field, '儲存成功（已確認）');
        } else {
            if (field === 'name') {
                originalUserName = userData.name;
            } else {
                originalReminderDays = Number(userData.preference);
            }

            setProfileStatus(field, '儲存失敗，請重試');
        }
    } catch (error) {
        console.error('確認儲存結果失敗：', error);
        if (accountSessionValid) {
            setProfileStatus(field, '儲存結果尚未確認，請重試');
        }
    }
}

retryUserDataButton.hidden = true;
userNameInput.disabled = true;
reminderDaysInput.disabled = true;
saveProfileButton.disabled = true;

async function loadUserData() {
    if (!accountSessionValid) return;
    try {
        retryUserDataButton.disabled = true;
        const response = await fetch('/user', {
            method: 'GET',
            credentials: 'include'
        });

        if (!hasActiveSettingsSession(response)) return;
        if (!response.ok) {
            throw new Error(`取的使用者資料失敗，HTTP ${response.status}`);
        }

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : {};

        if (!accountSessionValid) return;
        if (!result.userData?.email) {
            throw new Error('使用者資料格式錯誤或資料不存在');
        }

        const userData = result.userData;
        originalUserEmail = userData.email;

        document.getElementById('userName').value = userData.name;
        document.getElementById('userEmail').value = userData.email;
        document.getElementById('reminderDays').value = userData.preference;
        originalUserName = userData.name;
        originalReminderDays = Number(userData.preference);
        userDataLoaded = true;
        retryUserDataButton.hidden = true;
        userNameInput.disabled = false;
        reminderDaysInput.disabled = false;
        saveProfileButton.disabled = false;
        newCourseName.disabled = false;
        loadCourses();

    } catch (error) {
        if (!accountSessionValid) return;
        console.error('取得使用者資料失敗：', error);
        retryUserDataButton.hidden = false;
        alert('目前無法取得使用者資料，請稍後再試');
    }
    finally {
        retryUserDataButton.disabled = !accountSessionValid;
    }
}

retryUserDataButton.addEventListener('click', function() {
    retryUserDataButton.hidden = true;
    loadUserData();
});

const newCourseName = document.getElementById('newCourseName');
const addCourseButton = document.getElementById('addCourseButton');
const courseList = document.getElementById('courseList');
let coursesLoaded = false;
let isLoadingCourses = false;
let isAddingCourse = false;
let courseRequestVersion = 0;

const retryCoursesButton = document.getElementById('retryCoursesButton');

newCourseName.disabled = true;
addCourseButton.disabled = true;
retryCoursesButton.disabled = true;

// A session cookie can change before another tab's broadcast arrives.
async function requestCourses(options) {
    if (!accountSessionValid || !userDataLoaded) return null;
    const response = await fetch('/course/', {
        ...options,
        headers: { ...options.headers, 'X-Expected-User-Email': originalUserEmail }
    });
    if (!hasActiveSettingsSession(response)) return null;
    if (response.status === 409) {
        invalidateSettings();
        return null;
    }
    return response;
}

function addCourseToList(courseName, courseId) {
    const courseItem = document.createElement('div');
    courseItem.classList.add('course-item');
    courseItem.dataset.courseId = courseId;

    const courseText = document.createElement('span');
    courseText.textContent = courseName;

    courseItem.appendChild(courseText);

    const editButton = document.createElement('button');
    editButton.textContent = '編輯';
    editButton.classList.add('editCourseButton');

    editButton.addEventListener('click', async function(){
        if (!accountSessionValid || editButton.disabled || deleteButton.disabled) return;
        const newName = prompt('請輸入新的課程名稱', courseText.textContent);

        if (newName === null){
            return;
        }

        const trimmedName = newName.trim();

        if (trimmedName === ''){
            alert('課程名稱不能為空');
            return;
        }

        const otherCourses = courseList.querySelectorAll('.course-item span');

        for (let course of otherCourses){
            if (course !== courseText && course.textContent === trimmedName){
                alert('這個課程已經存在！');
                return;
            }
        }

        editButton.disabled = true;
        deleteButton.disabled = true;

        try{
            const response = await requestCourses({
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({
                    course_id: courseId,
                    course_name: trimmedName
                })
            });
            if (!response) return;

            const contentType = response.headers.get('content-type') || '';
            const result = contentType.includes('application/json') ? await response.json() : {};

            if (!accountSessionValid) return;
            if (!response.ok) {
                alert(result.message || '修改課程失敗');
                return;
            }

            courseText.textContent = trimmedName;
            alert('課程修改成功！');
        }
        catch (error){
            if (!accountSessionValid) return;
            console.error('修改課程失敗：', error);
            alert('目前無法連線到伺服器，請稍後再試');
        }
        finally {
            editButton.disabled = false;
            deleteButton.disabled = false;
        }
    });

    const deleteButton = document.createElement('button');
    deleteButton.textContent = '刪除';
    deleteButton.classList.add('deleteCourseButton');

    deleteButton.addEventListener('click', async function() {
        if (!accountSessionValid || editButton.disabled || deleteButton.disabled) return;
        const confirmed = confirm('確定要刪除此課程嗎？\n注意：刪除課程也會一併刪除該課程底下的所有任務');

        if (!confirmed){
            return;
        }

        editButton.disabled = true;
        deleteButton.disabled = true;

        try{
            const response = await requestCourses({
                method: 'DELETE',
                headers:{
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({
                    course_id: courseId
                })
            });
            if (!response) return;

            const contentType = response.headers.get('content-type') || '';
            const result = contentType.includes('application/json') ? await response.json() : {};

            if (!accountSessionValid) return;
            if (!response.ok){
                alert(result.message || '刪除課程失敗');
                return;
            }

            courseItem.remove();
            alert('課程刪除成功！');
        }
        catch (error) {
            if (!accountSessionValid) return;
            console.error('刪除課程失敗：', error);
            alert('目前無法連線到伺服器，請稍後再試');
        }
        finally {
            if (courseItem.isConnected) {
                editButton.disabled = false;
                deleteButton.disabled = false;
            }
        }
    });

    courseItem.appendChild(editButton);
    courseItem.appendChild(deleteButton);

    courseList.appendChild(courseItem);
}

async function loadCourses() {
    if (!accountSessionValid || !userDataLoaded || isLoadingCourses) return;

    isLoadingCourses = true;
    const requestVersion = courseRequestVersion;

    retryCoursesButton.hidden = true;
    retryCoursesButton.disabled = true;
    addCourseButton.disabled = true;

    try {
        const response = await requestCourses({
            method: 'GET',
            credentials: 'include'
        });
        if (!response) return;

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json')
            ? await response.json()
            : {};

        if (
            !accountSessionValid ||
            !userDataLoaded ||
            requestVersion !== courseRequestVersion
        ) {
            return;
        }

        if (!response.ok) {
            throw new Error(result.message || '無法取得課程清單');
        }

        if (!Array.isArray(result.courses)) {
            throw new Error('課程資料格式錯誤');
        }

        courseList.replaceChildren();

        result.courses.forEach(course => {
            addCourseToList(course.name, course._id);
        });

        coursesLoaded = true;

    } catch (error) {
        if (
            !accountSessionValid ||
            !userDataLoaded ||
            requestVersion !== courseRequestVersion
        ) {
            return;
        }

        console.error('載入課程清單失敗：', error);
        coursesLoaded = false;
        retryCoursesButton.hidden = false;
        alert(error.message || '目前無法取得課程清單，請稍後再試');

    } finally {
        isLoadingCourses = false;

        if (
            accountSessionValid &&
            userDataLoaded &&
            requestVersion === courseRequestVersion
        ) {
            retryCoursesButton.disabled = false;
            addCourseButton.disabled = !coursesLoaded;
        }
    }
}

addCourseButton.addEventListener('click', async function() {
    if (!accountSessionValid || !userDataLoaded || !coursesLoaded) {
        return;
    }

    if (isAddingCourse) return;

    const courseName = newCourseName.value.trim();

    if (courseName === '') {
        alert('請輸入課程名稱');
        return;
    }

    const existingCourses = courseList.querySelectorAll('.course-item span');

    for (const course of existingCourses) {
        if (course.textContent === courseName) {
            alert('此課程已存在');
            return;
        }
    }

    isAddingCourse = true;
    addCourseButton.disabled = true;

    const requestVersion = courseRequestVersion;
    const expectedUserEmail = originalUserEmail;

    try {
        const response = await fetch('/course/new/', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                course_name: courseName,
                expected_user_email: expectedUserEmail
            })
        });

        if (!hasActiveSettingsSession(response)) return;

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json')
            ? await response.json()
            : {};

        if (
            !accountSessionValid ||
            !userDataLoaded ||
            requestVersion !== courseRequestVersion
        ) {
            return;
        }

        if (response.status === 409) {
            invalidateSettings();
            return;
        }

        if (!response.ok) {
            alert(result.message || '新增課程失敗');
            return;
        }

        addCourseToList(courseName, result.course_id);
        newCourseName.value = '';

    } catch (error) {
        if (
            !accountSessionValid ||
            !userDataLoaded ||
            requestVersion !== courseRequestVersion
        ) {
            return;
        }

        console.error('新增課程失敗：', error);
        alert('目前無法連線到伺服器，請稍後再試');

    } finally {
        isAddingCourse = false;

        if (accountSessionValid && userDataLoaded) {
            addCourseButton.disabled = !coursesLoaded;
        }
    }
});


saveProfileButton.addEventListener('click', async function() {
    if (!userDataLoaded || !accountSessionValid) {
        alert('個人資料尚未載入完成，或登入帳號已變更，請重新載入頁面');
        return;
    }

    if (isSavingProfile) return;

    const userName = userNameInput.value.trim();
    const reminderDays = reminderDaysInput.value;
    const reminderDaysNumber = Number(reminderDays);

    const nameChanged = userName !== originalUserName;
    const reminderChanged = reminderDaysNumber !== originalReminderDays;

    if (nameChanged && userName === '') {
        alert('請輸入暱稱');
        return;
    }

    if (
        reminderDays.trim() === '' || !Number.isSafeInteger(reminderDaysNumber) || reminderDaysNumber < 0 || reminderDaysNumber > 7
    ) {
        alert('提醒天數必須介於 0 到 7 天');
        return;
    }

    if (!nameChanged && !reminderChanged) {
        alert('目前沒有修改任何資料');
        return;
    }

    isSavingProfile = true;
    saveProfileButton.disabled = true;

    try {
        if (nameChanged) {
            await saveProfileField(
                'name',
                userName,
                '/prefer/name/',
                { new_name: userName, expected_user_email: originalUserEmail }
            );
        }

        if (reminderChanged) {
            await saveProfileField(
                'reminder',
                reminderDaysNumber,
                '/prefer/countdown/',
                { new_countdown: reminderDaysNumber, expected_user_email: originalUserEmail }
            );
        }
    } finally {
        isSavingProfile = false;
        saveProfileButton.disabled = !accountSessionValid || !userDataLoaded;
    }
});

loadUserData();
