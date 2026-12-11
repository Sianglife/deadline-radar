const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { preview, response, settle } = require('../test-support/import-page');
const { alice, bob, fixture, httpClient } = require('../test-support/fixture');

const item = changes => ({ id: 10001, course_id: 20001, course_name: 'Course', title: 'Homework', end_time: '2026-12-15T15:59:00Z', type: 'homework', ...changes });
const counts = changes => ({ coursesCreated: 0, tasksCreated: 0, tasksUpdated: 0, tasksUnchanged: 0, tasksSkipped: 0, ...changes });
const identity = email => response(200, { userData: { email } });
const posts = page => page.calls.filter(call => call.options.method === 'POST');
function gate() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}

test('anonymous users keep a preloaded preview and navigate to the reserved login URL only after clicking', async () => {
    const page = preview(() => response(403, { message: 'please login first' }), JSON.stringify([item()]));
    await settle();
    assert.equal(page.elements.list.children.length, 1);
    assert.equal(page.elements['import-button'].textContent, '登入後匯入');
    assert.equal(page.elements['import-button'].disabled, false);
    assert.deepEqual(page.navigations, []);
    assert.equal(posts(page).length, 0);
    await page.click('import-button');
    assert.deepEqual(page.navigations, ['/login/']);
    assert.equal(posts(page).length, 0);
});

test('data arriving during the account check stays visible without an automatic redirect or POST', async () => {
    const account = gate();
    const page = preview(() => account.promise);
    await page.receive([item()]);
    assert.equal(page.elements.list.children.length, 1);
    assert.equal(page.elements['import-button'].disabled, true);
    account.resolve(await response(403, {}));
    await settle();
    assert.equal(page.elements['import-button'].disabled, false);
    assert.deepEqual(page.navigations, []);
});

test('confirmation sends only source fields with same-origin credentials and renders plain-text results', async () => {
    const page = preview(url => url === '/user' ? identity(alice) : response(200, counts({ coursesCreated: 1, tasksCreated: 1 })));
    await settle();
    const incoming = item({ title: '<img src=x onerror=alert(1)>', owner: bob, notified: true, _id: 'forged' });
    await page.receive([incoming]);
    assert.equal(posts(page).length, 0);
    assert.match(page.elements.list.textContent, /<img/);
    assert.match(page.elements.list.textContent, /23:59/);
    assert.match(page.elements['account-status'].textContent, /alice@example.com/);
    await page.click('import-button');
    const [sent] = posts(page);
    assert.equal(sent.url, '/import/tronclass');
    assert.equal(sent.options.credentials, 'same-origin');
    assert.equal(sent.options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(sent.options.body), { items: [item({ title: incoming.title })] });
    assert.equal(page.elements.result.hidden, false);
    assert.match(page.elements.result.textContent, /課程新增 1 筆；作業新增 1/);
});

test('an account change requires another explicit confirmation before any import is sent', async () => {
    let checks = 0;
    const page = preview(url => url === '/user' ? identity(++checks === 1 ? alice : bob) : response(200, counts({ tasksCreated: 1 })));
    await settle();
    await page.receive([item()]);
    await page.click('import-button');
    assert.equal(posts(page).length, 0);
    assert.match(page.elements.feedback.textContent, /登入帳號已變更/);
    assert.match(page.elements['account-status'].textContent, /bob@example.com/);
    await page.click('import-button');
    assert.equal(posts(page).length, 1);
});

test('an expired session detected before submission keeps the preview and waits for a login click', async () => {
    let checks = 0;
    const page = preview(() => ++checks === 1 ? identity(alice) : response(403, {}));
    await settle();
    await page.receive([item()]);
    await page.click('import-button');
    assert.equal(posts(page).length, 0);
    assert.equal(page.elements.list.children.length, 1);
    assert.deepEqual(page.navigations, []);
    await page.click('import-button');
    assert.deepEqual(page.navigations, ['/login/']);
});

test('missing users and failed account checks never enable a database write', async () => {
    for (const accountResponse of [() => response(200, { userData: null }), () => response(500, {}), () => Promise.reject(new Error('offline'))]) {
        const page = preview(accountResponse);
        await settle();
        await page.receive([item()]);
        await page.click('import-button');
        assert.equal(posts(page).length, 0);
    }
});

test('empty or malformed incoming data clears stale previews and disables submission', async () => {
    const page = preview(() => identity(alice));
    await settle();
    await page.receive([item()]);
    for (const bad of ['{', [], [null], [item({ id: 'bad' })], [item({ end_time: 'not-a-date' })], Array.from({ length: 201 }, () => item())]) {
        await page.receive(bad);
        assert.equal(page.elements['import-button'].disabled, true, JSON.stringify(bad));
        assert.equal(page.elements.list.children.length, 0);
    }
    assert.equal(posts(page).length, 0);
});

test('double clicks are locked while a POST is pending', async () => {
    const importing = gate();
    const page = preview(url => url === '/user' ? identity(alice) : importing.promise);
    await settle();
    await page.receive([item()]);
    const first = page.click('import-button');
    await settle();
    assert.equal(page.elements['import-button'].disabled, true);
    await page.click('import-button');
    assert.equal(posts(page).length, 1);
    importing.resolve(await response(200, counts({ tasksCreated: 1 })));
    await first;
    assert.equal(page.elements['import-button'].disabled, false);
});

test('receiving a new batch during the account recheck cancels the old submission', async () => {
    const checking = gate();
    let checks = 0;
    const page = preview(() => ++checks === 1 ? identity(alice) : checking.promise);
    await settle();
    await page.receive([item()]);
    const importing = page.click('import-button');
    await page.receive([item({ title: 'New batch' })]);
    checking.resolve(await identity(alice));
    await importing;
    assert.equal(posts(page).length, 0);
    assert.match(page.elements.feedback.textContent, /預覽資料已更新/);
});

test('errors from an in-flight batch never mark newly received preview rows as invalid', async () => {
    const importing = gate();
    const page = preview(url => url === '/user' ? identity(alice) : importing.promise);
    await settle();
    await page.receive([item()]);
    const sending = page.click('import-button');
    await settle();
    await page.receive([item({ title: 'New preview' })]);
    importing.resolve(await response(400, { error: 'INVALID_ITEM', itemIndex: 0, field: 'title' }));
    await sending;
    assert.match(page.elements.list.textContent, /New preview/);
    assert.equal(page.elements.list.children[0].classList.contains('invalid'), false);
    assert.match(page.elements.feedback.textContent, /^上一批資料/);
    assert.equal(JSON.parse(posts(page)[0].options.body).items[0].title, 'Homework');
});

for (const [status, body, expected] of [
    [401, {}, /預覽資料已保留/],
    [403, {}, /請求來源驗證失敗/],
    [400, { error: 'BATCH_CONFLICT', itemIndex: 0, field: 'course_name' }, /第 1 筆有互相衝突/],
    [413, {}, /超過 200 筆或 256 KiB/],
    [500, { partialImportPossible: true }, /可能已有部分資料寫入/],
    [200, {}, /未能確認匯入結果/],
]) {
    test(`HTTP ${status} errors preserve the preview without automatically retrying or redirecting`, async () => {
        const page = preview(url => url === '/user' ? identity(alice) : response(status, body));
        await settle();
        await page.receive([item()]);
        await page.click('import-button');
        assert.equal(posts(page).length, 1);
        assert.equal(page.elements.list.children.length, 1);
        assert.match(page.elements.feedback.textContent, expected);
        assert.deepEqual(page.navigations, []);
        if (status === 400) assert.equal(page.elements.list.children[0].classList.contains('invalid'), true);
        if (status === 401) assert.equal(page.elements['import-button'].textContent, '登入後匯入');
    });
}

test('a network failure keeps the exact batch available for manual retry', async () => {
    let attempts = 0;
    const page = preview(url => url === '/user' ? identity(alice)
        : ++attempts === 1 ? Promise.reject(new Error('offline')) : response(200, counts({ tasksCreated: 1 })));
    await settle();
    await page.receive([item()]);
    await page.click('import-button');
    assert.match(page.elements.feedback.textContent, /可能已有部分資料寫入/);
    assert.equal(posts(page).length, 1);
    await page.click('import-button');
    assert.equal(posts(page).length, 2);
    assert.equal(posts(page)[0].options.body, posts(page)[1].options.body);
    assert.equal(page.elements.result.hidden, false);
});

test('the served preview script can import and reimport through real HTTP and session cookies', async t => {
    const password = 'preview-test-password';
    const h = fixture({ users: [{ email: alice, passwdHash: await bcrypt.hash(password, 4) }] });
    const client = await httpClient(t, h.app());
    const html = await client.request('/import.html');
    assert.equal(html.status, 200);
    assert.match(html.text, /src="\/javascripts\/import.js" defer/);
    assert.equal((await client.request('/javascripts/import.js')).status, 200);
    assert.equal((await client.request('/login/')).status, 404, 'login page remains a reserved URL');
    await client.request('/login/', { method: 'POST', headers: { Origin: 'http://localhost:3000' }, body: { email: alice, password } });
    const page = preview((url, options) => fetch(new URL(url, client.base), {
        ...options, headers: { ...options.headers, Cookie: client.cookie(), Origin: 'http://localhost:3000' },
    }));
    // Initial identity lookup uses a real HTTP response.
    for (let attempt = 0; attempt < 500 && page.elements['refresh-account'].disabled; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(page.elements['refresh-account'].disabled, false, 'initial account check must finish');
    await page.receive([item()]);
    assert.equal(h.db.rows('tasks').length, 0);
    await page.click('import-button');
    assert.equal(h.db.rows('tasks').length, 1);
    assert.match(page.elements.result.textContent, /作業新增 1/);
    h.db.rows('tasks')[0].notified = true;
    await page.receive([item({ end_time: '2026-12-16T15:59:00Z' })]);
    await page.click('import-button');
    assert.equal(h.db.rows('tasks')[0].notified, false);
    assert.match(page.elements.result.textContent, /更新 1/);
    await page.click('import-button');
    assert.equal(h.db.rows('tasks').length, 1);
    assert.match(page.elements.result.textContent, /未變更 1/);
});
