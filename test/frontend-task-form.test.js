const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function assertTaskFormDisabled(page, disabled) {
    for (const id of ['taskTitle', 'taskCourse', 'newCourseName', 'taskType', 'taskDeadline', 'taskDescription', 'saveTaskButton']) {
        assert.equal(page.get(id).disabled, disabled, id);
    }
}

function taskPage({ tasks = [], preference = 3, onPatch, onPost, taskLoadStatus = 200 } = {}) {
    class Element {
        constructor(tag = 'div') {
            this.tag = tag; this.children = []; this.listeners = {}; this.style = {};
            this.classes = new Set(); this.classList = { add: value => this.classes.add(value) };
            this.value = ''; this.textContent = ''; this.disabled = false;
        }
        addEventListener(event, callback) { this.listeners[event] = callback; }
        dispatch(event) { return this.listeners[event]({ preventDefault() {} }); }
        appendChild(child) { child.remove(); this.children.push(child); child.parent = this; return child; }
        replaceChildren() {
            for (const child of [...this.children]) child.remove();
            if (this.tag === 'select') this.value = '';
        }
        remove() {
            if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
            this.parent = null;
        }
        insertBefore(child, reference) {
            child.remove(); this.children.splice(this.children.indexOf(reference), 0, child); child.parent = this;
        }
        get value() { return this._value; }
        set value(value) {
            const text = String(value);
            const missingOption = this.tag === 'select' && !this.options.some(option => option.value === text);
            this._value = missingOption ? '' : text;
        }
        get options() { return this.children; }
        get lastElementChild() { return this.children.at(-1); }
        querySelectorAll(selector) {
            const result = [];
            for (const child of this.children) {
                if (selector.startsWith('.') ? child.classes.has(selector.slice(1)) : child.tag === selector) result.push(child);
                result.push(...child.querySelectorAll(selector));
            }
            return result;
        }
        querySelector(selector) { return this.querySelectorAll(selector)[0]; }
        scrollIntoView() {}
    }
    const html = fs.readFileSync(path.join(__dirname, '../public/tasks.html'), 'utf8');
    const elements = new Map();
    for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) elements.set(match[2], new Element(match[1]));
    const get = id => elements.get(id);
    const defaults = { taskType: 'homework', taskCourse: '' };
    get('taskForm').reset = () => {
        for (const id of ['taskTitle', 'taskCourse', 'newCourseName', 'taskType', 'taskDeadline', 'taskDescription']) get(id).value = defaults[id] ?? '';
    };
    for (const [, id, options] of html.matchAll(/<select[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        for (const [, value] of options.matchAll(/<option value="([^"]*)"/g)) {
            const option = new Element('option');
            option.value = value;
            get(id).appendChild(option);
        }
    }
    const alerts = [];
    const requests = [];
    let accountMessage;
    const context = vm.createContext({
        document: { getElementById: get, createElement: tag => new Element(tag) },
        window: { addEventListener() {}, location: {} },
        BroadcastChannel: class {
            addEventListener(event, listener) { accountMessage = listener; }
        },
        alert: value => alerts.push(value),
        fetch: async (url, options = {}) => {
            const method = options.method ?? 'GET';
            requests.push({ url, method, body: options.body, headers: options.headers });
            const status = url === '/task/' && method === 'GET' ? taskLoadStatus : 200;
            let result = {};
            if (url === '/user' && (!options.method || options.method === 'GET')) {
                result = {
                    message: 'OK',
                    userData: {
                        preference,
                        email: 'alice@example.com'
                    }
                };
            }
            else if (url === '/course/' && (!options.method || options.method === 'GET')) {
                result = {
                    message: 'success',
                    courses: [{ _id: 'course-1', name: '測試課程' }]
                };
            }
            else if (url === '/task/' && (!options.method || options.method === 'GET')) {
                result = { message: 'success', tasks };
            }
            else if (url === '/course/new/') {
                result = { message: 'add course success', course_id: 'course-2' };
            }
            else if (url === '/task/' && options.method === 'PATCH') {
                if (onPatch) await onPatch();
                result = { message: 'update task success' };
            }
            else if (url === '/task/add') {
                if (onPost) await onPost();
                result = { message: 'add task success', task_id: 'task-1' };
            }
            else {
                result = { message: 'success' };
            }
            return {
                status,
                ok: status === 200,
                headers: { get: () => 'application/json' },
                json: async () => result
            };
        },
    });
    for (const match of html.matchAll(/<script src="([^"]+)"><\/script>/g)) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', match[1]), 'utf8'), context);
    }
    const ready = new Promise(resolve => setImmediate(resolve));
    return { get, alerts, context, html, ready, requests,
        changeAccount() { accountMessage({ data: { type: 'account-changed' } }); },
        async submit(values = {}) {
            const fields = { taskTitle: '作業一', taskCourse: 'course-1', taskType: 'homework', taskDeadline: '2027-01-01T00:15', taskDescription: '', ...values };
            for (const [id, value] of Object.entries(fields)) get(id).value = value;
            await get('taskForm').dispatch('submit');
        },
    };
}

test('adding a course sends the current user email', async () => {
    const page = taskPage();
    await page.ready;

    page.get('newCourseName').value = 'Chemistry';
    await page.get('newCourseName').dispatch('change');

    const request = page.requests.find(
        (item) => item.url === '/course/new/' && item.method === 'POST'
    );

    assert.ok(request, 'should send a POST request to add a course');
    assert.deepEqual(JSON.parse(request.body), {
        course_name: 'Chemistry',
        expected_user_email: 'alice@example.com'
    });
});

test('an account conflict while loading tasks clears the loaded courses and locks the page', async () => {
    const page = taskPage({ taskLoadStatus: 409 });
    await page.ready;

    assert.equal(page.get('taskCourse').options.length, 0);
    assert.equal(page.get('addTaskButton').disabled, true);
    assert.equal(page.get('retryTasksButton').disabled, true);
    assert.equal(page.get('taskLoadError').style.display, 'none');
    assert.deepEqual(page.alerts, ['登入帳號已變更，請重新載入頁面']);
});

test('an account change clears the draft and discards a pending task creation response', async () => {
    let finishPost;
    const page = taskPage({
        onPost: () => new Promise(resolve => { finishPost = resolve; })
    });
    await page.ready;

    page.get('addTaskButton').dispatch('click');
    const submission = page.submit();
    assert.equal(page.requests.at(-1).headers['X-Expected-User-Email'], 'alice@example.com');
    page.changeAccount();
    assert.equal(page.get('taskTitle').value, '');
    assert.equal(page.get('taskForm').style.display, 'none');
    assert.equal(page.get('taskCourse').options.length, 0);

    finishPost();
    await submission;
    assert.equal(page.get('homeworkList').children.length, 0);
    assert.equal(page.get('addTaskButton').disabled, true);
    assertTaskFormDisabled(page, true);
    await page.get('retryCoursesButton').dispatch('click');
    assert.equal(page.requests.length, 4);
    assert.deepEqual(page.alerts, ['登入帳號已變更，請重新載入頁面']);
});

test('optional descriptions and English task values work when creating a task', async () => {
    const page = taskPage();
    await page.ready;
    assert.doesNotMatch(page.html.match(/<textarea[^>]*id="taskDescription"[^>]*>/)[0], /\brequired\b/);
    await page.submit();
    const card = page.get('homeworkList').children[0];
    assert.equal(card.taskData.description, '');
    assert.equal(card.taskData.type, 'homework');
    assert.equal(card.querySelector('.task-type').textContent, '作業');
    assert.equal(card.taskData.course, '測試課程');
    assert.equal(card.taskData.deadline, '2027-01-01T00:15:00+08:00');
    assert.equal(card.querySelectorAll('p')[1].textContent, '截止日期: 2027/01/01 00:15（台灣時間）');
    assert.deepEqual(page.alerts, []);
});

test('editing a loaded task preserves its course without selecting it again', async () => {
    const task = {
        _id: 'saved-task',
        title: '原始標題',
        course_id: 'course-1',
        type: 'homework',
        endTime: '2027-01-01T00:15:00+08:00',
        description: ''
    };
    const page = taskPage({ tasks: [task] });
    await page.ready;

    assert.deepEqual(page.requests.map(({ method, url }) => `${method} ${url}`), ['GET /user', 'GET /course/', 'GET /task/']);
    for (const request of page.requests.slice(1)) {
        assert.equal(request.headers['X-Expected-User-Email'], 'alice@example.com');
    }
    const course = page.get('taskCourse');
    assert.ok(course.options.some(option => option.value === task.course_id && option.textContent === '測試課程'));
    const card = page.get('homeworkList').children[0];
    card.querySelector('.editTaskButton').dispatch('click');
    assert.equal(course.value, task.course_id);

    page.get('taskTitle').value = '更新標題';
    await page.get('taskForm').dispatch('submit');
    const { url, method, body, headers } = page.requests.at(-1);
    assert.equal(url, '/task/');
    assert.equal(method, 'PATCH');
    assert.equal(headers['X-Expected-User-Email'], 'alice@example.com');
    const update = JSON.parse(body);
    assert.equal(update.task_id, task._id);
    assert.equal(update.course_id, task.course_id);
    assert.equal(update.title, '更新標題');
});

test('editing restores Taiwan form values and moves a homework card into the test section', async () => {
    const page = taskPage();
    await page.ready;
    await page.submit({ taskDeadline: '2027-01-01T00:15:12.123' });
    const card = page.get('homeworkList').children[0];
    card.querySelector('.editTaskButton').dispatch('click');
    assert.equal(page.get('taskType').value, 'homework');
    assert.equal(page.get('taskDeadline').value, '2027-01-01T00:15:12.123');
    await page.submit({ taskType: 'test', taskTitle: '期末考', taskDeadline: page.get('taskDeadline').value });
    assert.equal(page.get('homeworkList').children.length, 0);
    assert.equal(page.get('testList').children[0], card);
    assert.equal(card.querySelector('.task-type').textContent, '考試');
    assert.equal(card.querySelector('h3').textContent, '期末考');
    await card.querySelector('.deleteTaskButton').dispatch('click');
    assert.equal(page.get('testList').children.length, 0);
});

test('UTC instants display and edit as Taiwan time and sort by their actual deadline', async () => {
    const page = taskPage();
    await page.ready;
    page.context.displayTask({ title: '較晚', course: '資料結構', type: 'test', deadline: '2026-12-31T17:00:00Z', description: '' });
    page.context.displayTask({ title: '較早', course: '資料結構', type: 'test', deadline: '2027-01-01T00:15:00+08:00', description: '' });
    const cards = page.get('testList').children;
    assert.equal(cards[0].taskData.title, '較早');
    assert.equal(cards[1].querySelectorAll('p')[1].textContent, '截止日期: 2027/01/01 01:00（台灣時間）');
    cards[1].querySelector('.editTaskButton').dispatch('click');
    assert.equal(page.get('taskDeadline').value, '2027-01-01T01:00:00');
});

test('invalid dates keep the form contents and do not create a task', async () => {
    const page = taskPage();
    await page.ready;
    await page.submit({ taskDeadline: '2026-02-30T12:00' });
    assert.equal(page.get('homeworkList').children.length, 0);
    assert.equal(page.get('taskDeadline').value, '2026-02-30T12:00');
    assert.match(page.alerts[0], /有效的截止時間/);
});

test('description whitespace and newlines survive creation and editing without trimming', async () => {
    const page = taskPage();
    await page.ready;
    const description = '  第一題\n\n第二題  ';
    await page.submit({ taskDescription: description });
    const card = page.get('homeworkList').children[0];
    assert.equal(card.taskData.description, description);
    assert.equal(card.querySelector('.task-description').textContent, '描述: ' + description);
    card.querySelector('.editTaskButton').dispatch('click');
    assert.equal(page.get('taskDescription').value, description);
    await page.submit({ taskDescription: '   ' });
    assert.equal(card.taskData.description, '   ');
    assert.equal(card.querySelector('.task-description').textContent, '描述:    ');
});

test('task reminder status uses the saved user preference', async () => {
    const task = {
        _id: 'reminder-task',
        title: '提醒測試',
        course_id: 'course-1',
        type: 'homework',
        endTime: new Date(Date.now() + 4 * 86400000).toISOString(),
        description: ''
    };

    const page = taskPage({
        tasks: [task],
        preference: 5
    });

    await page.ready;

    const card = page.get('homeworkList').children[0];

    assert.ok(card);
    assert.equal(card.querySelector('.remainingDays').style.color, 'red');
});

test('saving task A does not overwrite task B opened while PATCH is pending', async () => {
    let finishPatch;
    let notifyPatchStarted;

    const patchStarted = new Promise(resolve => {
        notifyPatchStarted = resolve;
    });

    const patchGate = new Promise(resolve => {
        finishPatch = resolve;
    });

    const tasks = [
        {
            _id: 'task-a',
            title: '任務 A',
            course_id: 'course-1',
            type: 'homework',
            endTime: '2027-01-01T00:15:00+08:00',
            description: 'A 的描述'
        },
        {
            _id: 'task-b',
            title: '任務 B',
            course_id: 'course-1',
            type: 'homework',
            endTime: '2027-01-02T00:15:00+08:00',
            description: 'B 的描述'
        }
    ];

    const page = taskPage({
        tasks,
        onPatch: async () => {
            notifyPatchStarted();
            await patchGate;
        }
    });

    await page.ready;

    const cards = page.get('homeworkList').children;
    const cardA = cards.find(card => card.taskData._id === 'task-a');
    const cardB = cards.find(card => card.taskData._id === 'task-b');

    assert.ok(cardA);
    assert.ok(cardB);

    cardA.querySelector('.editTaskButton').dispatch('click');
    page.get('taskTitle').value = 'A 更新後';

    const saving = page.get('taskForm').dispatch('submit');

    await patchStarted;

    cardB.querySelector('.editTaskButton').dispatch('click');
    assertTaskFormDisabled(page, true);

    finishPatch();
    await saving;

    assert.equal(cardA.querySelector('h3').textContent, 'A 更新後');
    assert.equal(cardB.querySelector('h3').textContent, '任務 B');
    assert.equal(page.get('taskTitle').value, '任務 B');
    assert.equal(page.get('taskDescription').value, 'B 的描述');
    assertTaskFormDisabled(page, false);
});


test('adding a task disables form-switching buttons until POST completes', async () => {
    let finishPost;
    let notifyPostStarted;

    const postStarted = new Promise(resolve => {
        notifyPostStarted = resolve;
    });

    const postGate = new Promise(resolve => {
        finishPost = resolve;
    });

    const page = taskPage({
        tasks: [{
            _id: 'existing-task',
            title: 'Existing task',
            course_id: 'course-1',
            type: 'homework',
            endTime: '2027-01-01T00:15:00+08:00',
            description: ''
        }],
        onPost: async () => {
            notifyPostStarted();
            await postGate;
        }
    });

    await page.ready;

    const saving = page.submit();

    await postStarted;

    assertTaskFormDisabled(page, true);
    assert.equal(page.get('addTaskButton').disabled, true);
    assert.equal(page.get('cancelTaskButton').disabled, true);

    const editButton = page.get('homeworkList')
        .querySelector('.editTaskButton');

    assert.ok(editButton);
    assert.equal(editButton.disabled, true);

    finishPost();
    await saving;

    assert.equal(page.get('addTaskButton').disabled, false);
    assert.equal(page.get('cancelTaskButton').disabled, false);
    assert.equal(editButton.disabled, false);
    assertTaskFormDisabled(page, false);
});

test('a failed task save re-enables the form and preserves its draft', async () => {
    let failPost;
    const page = taskPage({
        onPost: () => new Promise((_, reject) => { failPost = reject; })
    });
    await page.ready;

    const saving = page.submit({ taskTitle: '尚未儲存的標題', taskDescription: '尚未儲存的描述' });
    assertTaskFormDisabled(page, true);
    failPost(new Error('測試儲存失敗'));
    await saving;

    assertTaskFormDisabled(page, false);
    assert.equal(page.get('taskTitle').value, '尚未儲存的標題');
    assert.equal(page.get('taskDescription').value, '尚未儲存的描述');
    assert.equal(page.get('homeworkList').children.length, 0);
    assert.deepEqual(page.alerts, ['測試儲存失敗']);
});
