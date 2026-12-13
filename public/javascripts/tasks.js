let editingTask = null;
let reminderDays = 3;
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

addTaskButton.addEventListener('click', function(){
    taskForm.style.display = "block";
    taskForm.reset();
    editingTask = null;
    newCourseGroup.style.display = "none";
});

cancelTaskButton.addEventListener('click', function(){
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

function addCourse(courseName){
    const  existingCourse = Array.from(taskCourse.options).find(function(option){
        return option.value === courseName;
    });

    if(existingCourse){
        alert("課程已存在");
        taskCourse.value = courseName;
        return;
    }

    const option = document.createElement('option');
    // TODO(API 串接)：改用後端的課程 ID；新增課程須先呼叫 API 取得 course_id，再建立選項。
    // 本次僅調整現有表單，保留課名作為 value，不產生假 ID，也不新增 API 呼叫。
    option.value = courseName;
    option.textContent = courseName;

    taskCourse.insertBefore(option, taskCourse.lastElementChild);
    taskCourse.value = courseName;
}

newCourseName.addEventListener('change', function(){
    const courseName = newCourseName.value.trim();
    if(courseName === ""){
        return;
    }

    addCourse(courseName);

    newCourseName.value = "";
    newCourseGroup.style.display = "none";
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
        editingTask = taskItem;

        taskTitle.value = taskItem.taskData.title;
        taskCourse.value = taskItem.taskData.course;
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
    deleteTaskButton.addEventListener("click", function(){
        taskItem.remove();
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

taskForm.addEventListener('submit', function(event){
    event.preventDefault();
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

    const task = {
        title: title,
        course: course,
        type: type,
        deadline: deadline,
        description: description
    }

    if (editingTask) {
        editingTask.taskData = task;
        editingTask.querySelector("h3").textContent = task.title;
        editingTask.querySelectorAll("p")[0].textContent = `課程: ${task.course}`;
        editingTask.querySelector(".task-type").textContent = taskTypeLabels[task.type];
        editingTask.querySelectorAll("p")[1].textContent = `截止日期: ${taskTime.format(task.deadline)}（台灣時間）`;
        const remainingDays = calculateRemainingDays(task.deadline);
        const remainingDaysElement = editingTask.querySelector(".remainingDays");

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
        editingTask.querySelector(".task-description").textContent = `描述: ${task.description}`;

        editingTask.remove();

        if (task.type === 'homework'){
            homeworkList.appendChild(editingTask);
            sortTasks(homeworkList);
        }
        else{
            testList.appendChild(editingTask);
            sortTasks(testList);
        }

        editingTask = null;
    }
    else {
        displayTask(task);
    }

    taskForm.reset();

    newCourseGroup.style.display = "none";

    taskCourse.value = "";
});
