async function loadUserData() {
    try {
        const response = await fetch('/user', {
            method: 'GET',
            credentials: 'include'
        });

        if (!response.ok) {
            alert('無法取得使用者資料，請重新登入');
            window.location.href = 'login.html';
            return;
        }

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : {};

        if(!result.userData){
            alert('無法取得使用者資料，請重新登入');
            window.location.href = 'login.html';
            return;
        }

        const userData = result.userData;

        document.getElementById('userName').value = userData.name;
        document.getElementById('userEmail').value = userData.email;
        document.getElementById('reminderDays').value = userData.preference;

    } catch (error) {
        console.error('取得使用者資料失敗：', error);
        alert('目前無法取得使用者資料，請稍後再試');
    }
}

loadUserData();
loadCourses();



const newCourseName = document.getElementById('newCourseName')
const addCourseButton = document.getElementById('addCourseButton')
const courseList = document.getElementById('courseList')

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

        try{
            const response = await fetch('/course/', {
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

            const contentType = response.headers.get('content-type') || '';
            const result = contentType.includes('application/json') ? await response.json() : {};

            if (!response.ok) {
                alert(result.message || '修改課程失敗');
                return;
            }

            courseText.textContent = trimmedName;
            alert('課程修改成功！');
        }
        catch (error){
            console.error('修改課程失敗：', error);
            alert('目前無法連線到伺服器，請稍後再試');
        }
    });

    const deleteButton = document.createElement('button');
    deleteButton.textContent = '刪除';
    deleteButton.classList.add('deleteCourseButton');

    deleteButton.addEventListener('click', async function() {
        const confirmed = confirm('確定要刪除此課程嗎？\n注意：刪除課程也會一併刪除該課程底下的所有任務');

        if (!confirmed){
            return;
        }

        try{
            const response = await fetch('/course/', {
                method: 'DELETE',
                headers:{
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({
                    course_id: courseId
                })
            });

            const contentType = response.headers.get('content-type') || '';
            const result = contentType.includes('application/json') ? await response.json() : {};

            if (!response.ok){
                alert(result.message || '刪除課程失敗');
                return;
            }

            courseItem.remove();
            alert('課程刪除成功！');
        }
        catch (error) {
            console.error('刪除課程失敗：', error);
            alert('目前無法連線到伺服器，請稍後再試');
        }
    });

    courseItem.appendChild(editButton);
    courseItem.appendChild(deleteButton);

    courseList.appendChild(courseItem);
}

async function loadCourses() {
    try {
        const response = await fetch('/course/', {
            method: 'GET',
            credentials: 'include'
        });

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json')
            ? await response.json()
            : {};

        if (!response.ok) {
            alert(result.message || '無法取得課程清單');
            return;
        }

        if(!Array.isArray(result.courses)){
            alert('課程資料格式錯誤');
            return;
        }

        courseList.innerHTML = '';

        result.courses.forEach(course => {
            addCourseToList(course.name, course._id);
        });

    } catch (error) {
        console.error('取得課程清單失敗：', error);
        alert('目前無法取得課程清單，請稍後再試');
    }
}

newCourseName.addEventListener('keydown', function(event){
    if (event.key === 'Enter') {
        event.preventDefault();
        addCourseButton.click();
    }
});

addCourseButton.addEventListener('click', async function(){
    const courseName = newCourseName.value.trim();

    if(courseName === ""){
        alert("請輸入課程名稱");
        return;
    }
    const existingCourses = courseList.querySelectorAll('.course-item span');
    for (let course of existingCourses){
        if (course.textContent === courseName){
            alert('這個課程已經存在！');
            return;
        }
    }

    try{
        const response = await fetch('/course/new/', {
            method: 'POST',
            headers:{
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                course_name: courseName
            })
        });

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : {};

        if(!response.ok){
            alert(result.message || '新增課程失敗');
            return;
        }

        addCourseToList(courseName, result.course_id);
        newCourseName.value = '';
    }

    catch (error){
        console.error('新增課程失敗：', error);
        alert('目前無法連線到伺服器，請稍後再試');
    }
});

const saveProfileButton = document.getElementById('saveProfileButton');

saveProfileButton.addEventListener('click', async function(){
    const userName = document.getElementById('userName').value.trim();
    const reminderDays = document.getElementById('reminderDays').value;

    if (userName === '') {
        alert('請輸入暱稱');
        return;
    }

    const reminderDaysNumber = Number(reminderDays);

    if (reminderDays.trim() === '' || !Number.isSafeInteger(reminderDaysNumber) || reminderDaysNumber < 0 || reminderDaysNumber > 7) {
        alert('提醒天數必須介於 0 到 7 天');
        return;
    }

    try{
        const response = await fetch('/prefer/name/', {
            method: 'POST',
            headers:{
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                new_name: userName
            })
        });

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : {};

        if (!response.ok){
            alert(result.message || '暱稱更新失敗');
            return;
        }

        const countdownResponse = await fetch('/prefer/countdown/',{
            method: 'POST',
            headers:{
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                new_countdown: reminderDaysNumber
            })
        });

        const countdownContentType = countdownResponse.headers.get('content-type') || '';
        const countdownResult = countdownContentType.includes('application/json') ? await countdownResponse.json(): {};

        if (!countdownResponse.ok){
            alert('暱稱已更新，但提醒天數更新失敗：' + (countdownResult.message || '請稍後再試'));
            return;
        }

        alert('暱稱與提醒天數更新成功！');
    }

    catch (error){
        console.error('更新設定失敗：', error);
        alert('目前無法連線到伺服器，請稍後再試');
    }
});