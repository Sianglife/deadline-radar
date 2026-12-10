const newCourseName = document.getElementById('newCourseName')
const addCourseButton = document.getElementById('addCourseButton')
const courseList = document.getElementById('courseList')

newCourseName.addEventListener('keydown', function(event){
    if (event.key === 'Enter') {
        event.preventDefault();
        addCourseButton.click();
    }
});

addCourseButton.addEventListener('click', function(){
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

    const courseItem = document.createElement('div');
    courseItem.classList.add('course-item');
    const courseText = document.createElement('span');
    courseText.textContent = courseName;

    courseItem.appendChild(courseText);
    courseList.appendChild(courseItem);

    const deleteButton = document.createElement('button');
    deleteButton.textContent = '刪除'
    deleteButton.classList.add('deleteCourseButton');
    deleteButton.addEventListener('click', function(){
        courseItem.remove();
    });

    const editButton = document.createElement('button');
    editButton.textContent = '編輯';
    editButton.classList.add('editCourseButton');
    editButton.addEventListener('click', function(){
        const newName = prompt('請輸入新的課程名稱', courseText.textContent);
        if (newName === null){
            return;
        }

        if (newName.trim() === ''){
            alert('課程名稱不能為空');
            return;
        }

        const otherCourses = courseList.querySelectorAll('.course-item span');
        for (let course of otherCourses){
            if (course !== courseText && course.textContent === newName.trim()){
                alert('這個課程已經存在！');
                return;
            }
        }

        courseText.textContent = newName.trim();
    });

    courseItem.appendChild(editButton);

    courseItem.appendChild(deleteButton);

    newCourseName.value = "";
});

const saveProfileButton = document.getElementById('saveProfileButton');

saveProfileButton.addEventListener('click', function(){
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

    alert('資料驗證完成，尚未儲存');
});