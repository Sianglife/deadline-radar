let editingTask = null;
let reminderDays = 3;
const addTaskBtn = document.getElementById('addTaskBtn');
const taskForm = document.getElementById('taskForm');
const cancleTaskButton = document.getElementById('cancleTaskButton');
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

addTaskBtn.addEventListener('click', function(){
    taskForm.style.display = "block";
    taskForm.reset();
    editingTask = null;
    newCourseGroup.style.display = "none";
});

cancleTaskButton.addEventListener('click', function(){
    taskForm.style.display = "none";
    taskForm.reset();
    editingTask = null;
    newCourseGroup.style.display = "none";
});

taskCourse.addEventListener('change', function(){
    if(taskCourse.value === "新增課程"){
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
    const today = new Date();
    const deadlineDate = new Date(deadline);

    today.setHours(0, 0, 0, 0);
    deadlineDate.setHours(0, 0, 0, 0);

    const difference = deadlineDate - today;

    return Math.ceil(difference / (1000 * 60 * 60 * 24));
}

function displayTask(task){
    const taskItem = document.createElement('div');
    taskItem.classList.add('task-item');
    taskItem.taskData = task;

    taskItem.innerHTML = `
        <div class="task-header">
            <h3>${task.title}</h3>
            <span class="task-type">${task.type}</span>
        </div>
        <p>課程: ${task.course}</p>
        <p>截止日期: ${task.deadline}</p>
        <p class="remainingDays"></p>
        <p>描述: ${task.description}</p>
        <button class="editTaskButton">修改</button>
        <button class="deleteTaskButton">刪除</button>
    `;

    const remainingDays = calculateRemainingDays(task.deadline);
    const remainingDaysElement = taskItem.querySelector(".remainingDays");

    if (remainingDays > reminderDays) {
        remainingDaysElement.textContent = `還有 ${remainingDays} 天`;
        remainingDaysElement.style.color = "green";
    }
    else if (remainingDays >= 0) {
        remainingDaysElement.textContent = remainingDays === 0
        ? "今天截止"
        : `還有 ${remainingDays} 天`;
        remainingDaysElement.style.color = "red";
    }
    else {
        remainingDaysElement.textContent = `已逾期 ${Math.abs(remainingDays)} 天`;
        remainingDaysElement.style.color = "red";
    }

    if (task.type === "作業"){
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
        taskDeadline.value = taskItem.taskData.deadline;
        taskDescription.value = taskItem.taskData.description;

        taskForm.style.display = "block";
    });
    const deleteTaskButton = taskItem.querySelector(".deleteTaskButton");
    deleteTaskButton.addEventListener("click", function(){
        taskItem.remove();
    });
}

function sortTasks(list) {
    const tasks = Array.from(list.querySelectorAll(".task-item"));

    tasks.sort(function(a, b) {
        const deadlineA = new Date(
            a.querySelectorAll("p")[1].textContent.replace("截止日期: ", "")
        );

        const deadlineB = new Date(
            b.querySelectorAll("p")[1].textContent.replace("截止日期: ", "")
        );

        return deadlineA - deadlineB;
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
    const deadline = taskDeadline.value;
    const description = taskDescription.value.trim();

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
        editingTask.querySelector(".task-type").textContent = task.type;
        editingTask.querySelectorAll("p")[1].textContent = `截止日期: ${task.deadline}`;
        const remainingDays = calculateRemainingDays(task.deadline);
        const remainingDaysElement = editingTask.querySelector(".remainingDays");

        if (remainingDays > reminderDays) {
            remainingDaysElement.textContent = `還有 ${remainingDays} 天`;
            remainingDaysElement.style.color = "green";
        }
        else if (remainingDays >= 0) {
            remainingDaysElement.textContent = remainingDays === 0
            ? "今天截止"
            : `還有 ${remainingDays} 天`;
        remainingDaysElement.style.color = "red";
        }
        else {
            remainingDaysElement.textContent = `已逾期 ${Math.abs(remainingDays)} 天`;
            remainingDaysElement.style.color = "red";
        }
        editingTask.querySelectorAll("p")[3].textContent = `描述: ${task.description}`;

        if (task.type === "作業"){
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