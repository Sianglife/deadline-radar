const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { fixture, alice } = require('../test-support/fixture');
const accountValidation = require('../public/javascripts/account-validation');

const validEmails = ['student@example.com', 'First.Last+tag@sub.example.edu.tw', 'student-name@EXAMPLE.COM'];
const invalidEmails = ['not-an-email', '@example.com', 'student@', 'student@@example.com', 'student@localhost',
    'stu dent@example.com', 'student@exam ple.com', 'student@example..com', 'student@-example.com',
    'student@example-.com', 'student@my_domain.com', 'student@' + 'a'.repeat(64) + '.com'];
const signup = { email: alice, name: 'Alice', password: 'example-password', preference: 3 };

// Load the actual scripts in their HTML order with browser APIs stubbed.
function frontend(page, responseStatus = () => 200) {
    const html = fs.readFileSync(path.join(__dirname, '../public', page + '.html'), 'utf8');
    const elements = new Map();
    const alerts = [];
    const requests = [];
    const location = { href: '' };
    let accountMessageHandler;
    class MockBroadcastChannel {
        addEventListener(event, callback) {
            if (event === 'message') {
                accountMessageHandler = callback;
            }
        }
        postMessage() {}
        close() {}
    }
    const document = { getElementById(id) {
        if (!elements.has(id)) elements.set(id, {
            value: '',
            textContent: '',
            hidden: true,
            disabled: false,
            listeners: {},
            attributes: {},
            children: [],
            replaceChildren(...children) {
                this.children = children;
            },
            querySelectorAll() {
                return this.children.map(child => child.children[0]);
            },
            addEventListener(event, callback) { this.listeners[event] = callback; },
            setAttribute(name, value) { this.attributes[name] = value; },
            removeAttribute(name) { delete this.attributes[name]; },
            focus() {},
        });
        return elements.get(id);
    } };
    const context = vm.createContext({
        BroadcastChannel: MockBroadcastChannel,
        document,
        TextEncoder,
        alert: message => alerts.push(message),
        console: { error() {} },
        async fetch(url, options) {
            requests.push({ url, options });
            const status = responseStatus(url, options);
            return {
                status,
                ok: status >= 200 && status < 300,
                headers: { get: () => 'application/json' },
                async json() {
                    if (url === '/user') {
                        return { userData: { name: 'Alice', email: alice, preference: 3 } };
                    }
                    if (url === '/course/') {
                        return { message: 'success', courses: [] };
                    }
                    return { message: 'success' };
                }
            };
        },
        window: {
            location,
            listeners: {},
            addEventListener(event, callback) {
                this.listeners[event] = callback;
            },
            dispatchEvent(event) {
                this.listeners[event.type]?.(event);
            }
        }
    });
    for (const match of html.matchAll(/<script src="([^"]+)"><\/script>/g)) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', match[1]), 'utf8'), context);
    }
    return {
        html,
        element: id => document.getElementById(id),
        requests,
        location,
        inputPassword(value) {
            const input = document.getElementById('password');
            input.value = value;
            input.listeners.input();
        },
        async submit(values) {
            if(page === 'settings'){
                await new Promise(resolve => setImmediate(resolve));
            }
            alerts.length = 0;
            requests.length = 0;
            location.href = '';
            for (const [id, value] of Object.entries(values)) document.getElementById(id).value = value;
            const target = page === 'settings' ? 'saveProfileButton' : page + 'Form';
            const event = page === 'settings' ? 'click' : 'submit';
            await document.getElementById(target).listeners[event]({ preventDefault() {} });
            return [...alerts];
        },
        notifyAccountChanged() {
            accountMessageHandler({ data: { type: 'account-changed' } });
        },
    };
}

async function assertSuccessfulSubmission(form, page, values) {
    const alerts = await form.submit(values);
    assert.equal(form.requests.length, 1);
    const [{ url, options }] = form.requests;
    assert.equal(url, `/${page}/`);
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    const email = values.email.trim();

    if (page === 'signup') {
        assert.equal(body.email, email);
        assert.deepEqual(alerts, ['註冊成功！請登入帳號']);
        return;
    }

    assert.deepEqual(body, {
        email,
        password: values.password,
    });
    assert.equal(form.location.href, 'index.html');
}

for (const route of ['/signup/', '/login/']) {
    test(route + ' rejects malformed email before accessing the database', async () => {
        const h = fixture();
        for (const email of invalidEmails) {
            const response = await h.request('user', 'post', route, { ...signup, email }, {}, { Origin: 'http://localhost:3000' });
            assert.equal(response.statusCode, 400, email);
            assert.equal(response.body.message, 'invalid email');
        }
        assert.equal(h.db.stats.calls, 0);
    });
}

test('signup accepts basic email syntax and reminder boundary 7 without verifying mailbox ownership', async () => {
    const h = fixture();
    for (const [index, email] of validEmails.entries()) {
        const response = await h.request('user', 'post', '/signup/', { ...signup, email: ' ' + email + ' ', preference: index === 0 ? 7 : ' 7 ' }, {});
        assert.equal(response.statusCode, 200, email);
        const user = h.db.rows('users').at(-1);
        assert.equal(user.email, email);
        assert.equal(user.preference, 7);
    }
});

for (const page of ['signup', 'login']) {
    const values = { name: 'Alice', email: alice, password: 'example-password', reminderDays: '3' };
    test(page + ' validates email addresses using the shared server rule', async () => {
        const form = frontend(page);
        for (const email of invalidEmails) {
            assert.equal(accountValidation.isValidEmail(email), false);
            assert.match((await form.submit({ ...values, email }))[0], /電子郵件/, email);
        }
        for (const email of validEmails) {
            assert.equal(accountValidation.isValidEmail(email), true);
            await assertSuccessfulSubmission(form, page, { ...values, email: ' ' + email + ' ' });
        }
    });
    test(page + ' checks UTF-8 bytes and rejects whitespace-only passwords without stripping password spaces', async () => {
        const form = frontend(page);
        for (const password of ['   ', '\t\n', '\u3000']) {
            assert.deepEqual(await form.submit({ ...values, password }), []);
            assert.match(form.element('passwordError').textContent, /空白/);
        }
        for (const password of ['a'.repeat(72), '中'.repeat(24), '😀'.repeat(18), ' padded password ']) {
            await assertSuccessfulSubmission(form, page, { ...values, password });
        }
        
        for (const password of ['a'.repeat(73), '中'.repeat(25), '😀'.repeat(19), ' ' + 'a'.repeat(72)]) {
            assert.deepEqual(await form.submit({ ...values, password }), []);
            assert.match(form.element('passwordError').textContent, /72 bytes/);
            assert.equal(form.element('passwordError').hidden, false);
            assert.equal(form.element('password').attributes['aria-invalid'], 'true');
        }
    });
    test(page + ' shows password feedback only after a failed submit and clears it when corrected', async () => {
        const form = frontend(page);
        form.inputPassword('😀'.repeat(19));
        assert.equal(form.element('passwordError').hidden, true);
        assert.equal(form.element('passwordError').textContent, '');
        assert.deepEqual(await form.submit({ ...values, password: '😀'.repeat(19) }), []);
        assert.equal(form.element('passwordError').hidden, false);
        form.inputPassword('😀'.repeat(18));
        assert.equal(form.element('passwordError').hidden, true);
        assert.equal(form.element('passwordError').textContent, '');
        assert.equal(form.element('password').attributes['aria-invalid'], undefined);
        await assertSuccessfulSubmission(form, page, { ...values, password: '😀'.repeat(18) });
    });
}

test('signup rejects names that become empty after trimming, including full-width spaces', async () => {
    const form = frontend('signup');
    for (const name of ['   ', '\t\n', '\u3000']) {
        assert.match((await form.submit({ name, email: alice, password: 'password', reminderDays: '3' }))[0], /暱稱/);
    }
    assert.deepEqual(await form.submit({ name: ' 同學 ', email: alice, password: 'password', reminderDays: '3' }), ['註冊成功！請登入帳號']);
});

test('signup and settings both accept 0 and 7 and reject 8 and fractional reminders', async () => {
    for (const page of ['signup', 'settings']) {
        const form = frontend(page);
        const values = {
            name: 'Alice',
            userName: 'Alice',
            email: alice,
            password: 'password'
        };

        for (const reminderDays of ['0', '7']) {
            const alerts = await form.submit({ ...values, reminderDays });

            if (page === 'signup') {
                assert.match(alerts[0], /註冊成功！請登入帳號/);
            } else {
                assert.equal(alerts.length, 0);
                assert.equal(
                    form.element('reminderDaysStatus').textContent,
                    '儲存成功'
                );
            }
        }

        for (const reminderDays of ['', '-1', '0.5', '8']) {
            const alerts = await form.submit({ ...values, reminderDays });
            assert.match(alerts[0], /0 到 7/);
        }
    }
});

test('settings clears and disables course controls after account changes', async () => {
    const form = frontend('settings');

    await new Promise(resolve => setImmediate(resolve));

    assert.equal(form.element('newCourseName').disabled, false);
    assert.equal(form.element('addCourseButton').disabled, false);

    form.element('newCourseName').value = 'Physics';
    form.element('courseList').children.push({});
    assert.equal(form.element('courseList').children.length, 1);

    form.notifyAccountChanged();

    assert.equal(form.element('newCourseName').disabled, true);
    assert.equal(form.element('addCourseButton').disabled, true);
    assert.equal(form.element('retryCoursesButton').disabled, true);
    assert.equal(form.element('newCourseName').value, '');
    assert.equal(form.element('courseList').children.length, 0);
});

test('an account change during initial user fetch cannot reactivate settings', async () => {
    const form = frontend('settings');
    form.notifyAccountChanged();
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(form.requests.map(request => request.url), ['/user']);
    assert.equal(form.element('userEmail').value, '');
    for (const id of ['saveProfileButton', 'retryUserDataButton', 'newCourseName', 'addCourseButton', 'retryCoursesButton']) {
        assert.equal(form.element(id).disabled, true, id);
    }
});

test('course account conflict locks settings even without an account broadcast', async () => {
    const form = frontend('settings', url => url === '/course/' ? 409 : 200);
    await new Promise(resolve => setImmediate(resolve));

    const request = form.requests.find(request => request.url === '/course/');
    assert.equal(request.options.headers['X-Expected-User-Email'], alice);
    assert.equal(form.element('userEmail').value, '');
    assert.equal(form.element('saveProfileButton').disabled, true);
    assert.equal(form.element('addCourseButton').disabled, true);
    assert.equal(form.element('retryCoursesButton').disabled, true);
});

function assertSettingsRequireLogin(form) {
    assert.equal(form.location.href, 'login.html');
    for (const id of ['userName', 'userEmail', 'reminderDays', 'newCourseName']) {
        assert.equal(form.element(id).value, '', id);
    }
    for (const id of ['userName', 'reminderDays', 'saveProfileButton', 'retryUserDataButton',
        'newCourseName', 'addCourseButton', 'retryCoursesButton']) {
        assert.equal(form.element(id).disabled, true, id);
    }
    assert.equal(form.element('userNameStatus').textContent, '');
    assert.equal(form.element('reminderDaysStatus').textContent, '');
    assert.equal(form.element('courseList').children.length, 0);
}

test('an expired session stops profile saves without verifying or saving another field', async () => {
    const form = frontend('settings', url => url === '/prefer/name/' ? 403 : 200);
    const alerts = await form.submit({ userName: 'New name', reminderDays: '5' });

    assert.deepEqual(form.requests.map(request => request.url), ['/prefer/name/']);
    assert.deepEqual(alerts, ['登入已過期，請重新登入']);
    assertSettingsRequireLogin(form);
});

test('an expired session during profile verification clears settings and prompts login', async () => {
    let saveAttempted = false;
    const form = frontend('settings', url => {
        if (url === '/prefer/countdown/') {
            saveAttempted = true;
            return 500;
        }
        return url === '/user' && saveAttempted ? 403 : 200;
    });
    const alerts = await form.submit({ userName: 'Alice', reminderDays: '5' });

    assert.deepEqual(form.requests.map(request => request.url), ['/prefer/countdown/', '/user']);
    assert.deepEqual(alerts, ['登入已過期，請重新登入']);
    assertSettingsRequireLogin(form);
});

test('an expired session on course creation clears settings and prompts login', async () => {
    const form = frontend('settings', url => url === '/course/new/' ? 403 : 200);
    await new Promise(resolve => setImmediate(resolve));
    form.element('courseList').children.push({ children: [{ textContent: 'Physics' }] });
    form.element('newCourseName').value = 'Chemistry';

    await form.element('addCourseButton').listeners.click();

    assert.deepEqual(form.requests.map(request => request.url), ['/user', '/course/', '/course/new/']);
    assertSettingsRequireLogin(form);
});
