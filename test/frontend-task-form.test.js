const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function taskPage() {
    class Element {
        constructor(tag = 'div') {
            this.tag = tag; this.children = []; this.listeners = {}; this.style = {};
            this.classes = new Set(); this.classList = { add: value => this.classes.add(value) };
            this.value = ''; this.textContent = '';
        }
        addEventListener(event, callback) { this.listeners[event] = callback; }
        dispatch(event) { return this.listeners[event]({ preventDefault() {} }); }
        appendChild(child) { child.remove(); this.children.push(child); child.parent = this; return child; }
        remove() {
            if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
            this.parent = null;
        }
        insertBefore(child, reference) {
            child.remove(); this.children.splice(this.children.indexOf(reference), 0, child); child.parent = this;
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
    for (const value of ['', '__add_course__']) {
        const option = new Element('option'); option.value = value; get('taskCourse').appendChild(option);
    }
    const alerts = [];
    const context = vm.createContext({
        document: { getElementById: get, createElement: tag => new Element(tag) },
        alert: value => alerts.push(value),
        fetch() { assert.fail('This change must not introduce API calls'); },
    });
    for (const match of html.matchAll(/<script src="([^"]+)"><\/script>/g)) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', match[1]), 'utf8'), context);
    }
    context.addCourse('資料結構');
    return { get, alerts, context, html,
        submit(values = {}) {
            const fields = { taskTitle: '作業一', taskCourse: '資料結構', taskType: 'homework', taskDeadline: '2027-01-01T00:15', taskDescription: '', ...values };
            for (const [id, value] of Object.entries(fields)) get(id).value = value;
            get('taskForm').dispatch('submit');
        },
    };
}

test('optional descriptions and English task values work in the existing local form without API calls', () => {
    const page = taskPage();
    assert.doesNotMatch(page.html.match(/<textarea[^>]*id="taskDescription"[^>]*>/)[0], /\brequired\b/);
    page.submit();
    const card = page.get('homeworkList').children[0];
    assert.equal(card.taskData.description, '');
    assert.equal(card.taskData.type, 'homework');
    assert.equal(card.querySelector('.task-type').textContent, '作業');
    assert.equal(card.taskData.course, '資料結構');
    assert.equal(card.taskData.deadline, '2027-01-01T00:15:00+08:00');
    assert.equal(card.querySelectorAll('p')[1].textContent, '截止日期: 2027/01/01 00:15:00（台灣時間）');
    assert.deepEqual(page.alerts, []);
});

test('editing restores Taiwan form values and moves a homework card into the test section', () => {
    const page = taskPage();
    page.submit({ taskDeadline: '2027-01-01T00:15:12.123' });
    const card = page.get('homeworkList').children[0];
    card.querySelector('.editTaskButton').dispatch('click');
    assert.equal(page.get('taskType').value, 'homework');
    assert.equal(page.get('taskDeadline').value, '2027-01-01T00:15:12.123');
    page.submit({ taskType: 'test', taskTitle: '期末考', taskDeadline: page.get('taskDeadline').value });
    assert.equal(page.get('homeworkList').children.length, 0);
    assert.equal(page.get('testList').children[0], card);
    assert.equal(card.querySelector('.task-type').textContent, '考試');
    assert.equal(card.querySelector('h3').textContent, '期末考');
    card.querySelector('.deleteTaskButton').dispatch('click');
    assert.equal(page.get('testList').children.length, 0);
});

test('UTC instants display and edit as Taiwan time and sort by their actual deadline', () => {
    const page = taskPage();
    page.context.displayTask({ title: '較晚', course: '資料結構', type: 'test', deadline: '2026-12-31T17:00:00Z', description: '' });
    page.context.displayTask({ title: '較早', course: '資料結構', type: 'test', deadline: '2027-01-01T00:15:00+08:00', description: '' });
    const cards = page.get('testList').children;
    assert.equal(cards[0].taskData.title, '較早');
    assert.equal(cards[1].querySelectorAll('p')[1].textContent, '截止日期: 2027/01/01 01:00:00（台灣時間）');
    cards[1].querySelector('.editTaskButton').dispatch('click');
    assert.equal(page.get('taskDeadline').value, '2027-01-01T01:00:00');
});

test('invalid dates keep the form contents and do not create a task', () => {
    const page = taskPage();
    page.submit({ taskDeadline: '2026-02-30T12:00' });
    assert.equal(page.get('homeworkList').children.length, 0);
    assert.equal(page.get('taskDeadline').value, '2026-02-30T12:00');
    assert.match(page.alerts[0], /有效的截止時間/);
});

test('description whitespace and newlines survive creation and editing without trimming', () => {
    const page = taskPage();
    const description = '  第一題\n\n第二題  ';
    page.submit({ taskDescription: description });
    const card = page.get('homeworkList').children[0];
    assert.equal(card.taskData.description, description);
    assert.equal(card.querySelector('.task-description').textContent, '描述: ' + description);
    card.querySelector('.editTaskButton').dispatch('click');
    assert.equal(page.get('taskDescription').value, description);
    page.submit({ taskDescription: '   ' });
    assert.equal(card.taskData.description, '   ');
    assert.equal(card.querySelector('.task-description').textContent, '描述:    ');
});
