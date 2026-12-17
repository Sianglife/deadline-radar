const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (dir, file) => fs.readFileSync(path.join(__dirname, '../poc/tronclass', dir, file), 'utf8');
const source = 'https://tronclass.ntou.edu.tw';
const year = { id: 42, name: '115' };
const term = { id: 468, academic_year_id: 42, real_name: '1', is_active: false };
const course = id => ({
    id, academic_year_id: 42, semester_id: 468, subject_code: 'B5703N54',
    department: { name: '資訊工程學系' }, grade: { name: '3' }, klass: { name: 'B' }
});
const todo = (course_id, id = course_id) => ({
    id, course_id, course_name: '資料庫系統', title: '作業',
    end_time: '2026-12-20T15:59:00Z', type: 'homework'
});

// 以新的 JS context 執行注入函式，避免測試誤用 popup 內的閉包。
async function popup({ dir = 'extension', todos = [todo(1)], pages = [[course(1)]],
    detail, fail, wrongTarget = false, loadingAttempts = 0, stalled = false } = {}) {
    const manifest = JSON.parse(read(dir, 'manifest.json'));
    const origin = new URL(manifest.host_permissions[0]).origin;
    const calls = [], opened = [], events = [], lines = [];
    const ui = {
        fetch: {}, send: {}, status: {}, warning: {}, accept: {},
        list: { replaceChildren() { lines.length = 0; }, append(li) { lines.push(li.children); } },
        payload: { dispatchEvent(e) { events.push(e.type); } }
    };
    const document = {
        readyState: 'complete',
        getElementById: id => ui[id],
        createElement: tag => ({ tag, append(...children) { this.children = children; } })
    };
    const json = body => Response.json(body);
    async function fetch(url, options) {
        calls.push(url);
        assert.equal(options.mode, 'same-origin');
        if (url === '/api/todos?no-intercept=true') return json({ todo_list: todos });
        if (fail) return fail(url, options);
        if (url.startsWith('/api/my-academic-years?')) return json({ academic_years: [year] });
        if (url === '/api/my-semesters?') return json({ semesters: [term] });
        if (url === '/api/my-courses') {
            const { page, page_size } = JSON.parse(options.body);
            assert.equal(options.method, 'POST');
            assert.equal(page_size, 10);
            return json({ courses: pages[page - 1], pagination: { total_pages: pages.length } });
        }
        return json(detail ?? {});
    }
    const chrome = {
        runtime: { getManifest: () => manifest },
        tabs: {
            query: async () => [{ id: 1, url: source }],
            create: async ({ url }) => { opened.push(url); return { id: 2 }; },
            update: async () => {}
        },
        scripting: { async executeScript({ func, args = [], target }) {
            if (target.tabId === 2 && stalled) return new Promise(() => {});
            document.readyState = target.tabId === 2 && loadingAttempts-- > 0 ? 'loading' : 'complete';
            const location = target.tabId === 1 ? { origin: source } :
                { origin: wrongTarget ? source : origin, pathname: '/import.html' };
            const fn = vm.runInNewContext('(' + func.toString() + ')',
                { location, document, Event, fetch, AbortSignal });
            return [{ result: structuredClone(await fn(...args)) }];
        } }
    };
    let now = Date.now();
    class MockDate extends Date { static now() { return now; } }
    vm.runInNewContext(read(dir, 'popup.js'), {
        chrome, document, URL, Date: MockDate, clearTimeout,
        setTimeout(fn, ms) {
            if (ms === 60000) return stalled ? setTimeout(fn, 0) : undefined;
            now += ms;
            fn();
        }
    });
    await ui.fetch.onclick();
    return { ui, calls, opened, events, lines, async send() {
        await ui.send.onclick();
        return ui.payload.value && JSON.parse(ui.payload.value);
    } };
}

test('both packages keep the six-field handoff and their own preview origin', async () => {
    for (const file of ['popup.html', 'popup.js']) {
        assert.equal(read('extension', file), read('extension-localhost', file));
    }
    for (const [dir, origin] of [['extension', 'https://deadline-radar-ls0q.onrender.com'],
        ['extension-localhost', 'http://localhost:3000']]) {
        const p = await popup({ dir, todos: [{ ...todo(1), extra: true }, todo(1, 2),
            { ...todo(3), type: 'questionnaire' }], pages: [[course(1)], [course(3)]] });
        assert.equal(p.ui.warning.hidden, true);
        assert.deepEqual(await p.send(), [1, 2].map(id =>
            ({ ...todo(1, id), course_name: '資料庫系統（115-1 資工3B）' })));
        assert.equal(p.calls.length, 4);
        assert.deepEqual(p.opened, [origin + '/import.html']);
        assert.deepEqual(p.events, ['input']);
    }
});

test('multiple pages, unknown departments, identical labels and Unicode truncation', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => course(i + 1));
    rows[1].department.name = '外國語文學系';
    const todos = rows.map(c => todo(c.id));
    todos[11].course_name = '🌊'.repeat(220);
    const p = await popup({ todos, pages: [rows.slice(0, 10), rows.slice(10)] });
    const names = (await p.send()).map(x => x.course_name);
    assert.equal(p.calls.length, 5);
    assert.equal(new Set(names).size, 12);
    assert.equal(names[0], '資料庫系統（115-1 資工3B #1）');
    assert.equal(names[1], '資料庫系統（115-1 外國語文學系3B）');
    assert.equal([...names[11]].length, 200);
    assert.match(names[11], /^🌊+（115-1 資工3B）$/u);
});

test('missing course fetched once with nested year and term, incorrect IDs ignored', async () => {
    for (const id of [1, 2]) {
        const p = await popup({ todos: [todo(1), todo(1, 5)], pages: [[]],
            detail: { course: { ...course(id), academic_year_id: undefined, semester_id: undefined,
                academic_year: year, semester: term } } });
        assert.equal(p.calls.filter(x => x.startsWith('/api/courses/1?')).length, 1);
        assert.equal(p.ui.send.disabled, id !== 1);
        assert.equal(p.lines.length, 2);
        if (id === 1) assert.match(p.lines[0][0].textContent, /115-1 資工3B/);
    }
});

test('partial metadata requires explicit consent, reset on reload', async () => {
    const p = await popup({ todos: [1, 2, 3, 4].map(id => todo(id)), pages: [[
        { ...course(1), klass: null }, { ...course(2), semester_id: 0, academic_year_id: 0 },
        { ...course(3), semester_id: null, subject_code: null }, { id: 4 }
    ]] });
    assert.equal(await p.send(), undefined);
    assert.equal(p.opened.length, 0);
    p.ui.accept.checked = true;
    p.ui.accept.onchange();
    assert.deepEqual((await p.send()).map(x => x.course_name), [
        '資料庫系統（115-1）', '資料庫系統（B5703N54）', '資料庫系統（資工3B）', '資料庫系統'
    ]);
    await p.ui.fetch.onclick();
    assert.equal(p.ui.accept.checked, false);
    assert.equal(p.ui.send.disabled, true);
});

test('HTTP, non-JSON and simulated timeout preserve homework', async () => {
    for (const fail of [() => new Response('', { status: 503 }), () => new Response('<html>'),
        () => { throw new DOMException('timeout', 'TimeoutError'); }]) {
        const p = await popup({ fail });
        assert.equal(p.ui.warning.hidden, false);
        assert.equal(p.ui.send.disabled, true);
        p.ui.accept.checked = true;
        p.ui.accept.onchange();
        assert.deepEqual(await p.send(), [todo(1)]);
    }
});

test('repeated pages stop and conflicting source names share one label per ID', async () => {
    const pages = [[course(1)], [course(1)], [course(2)]];
    const p = await popup({ pages, todos: [todo(1), { ...todo(1, 3), course_name: '舊名稱' }, todo(2)] });
    assert.equal(p.calls.filter(x => x === '/api/my-courses').length, 2);
    assert.equal(p.calls.filter(x => x.startsWith('/api/courses/2?')).length, 1);
    p.ui.accept.checked = true;
    p.ui.accept.onchange();
    const [first, second, third] = await p.send();
    assert.equal(first.course_name, second.course_name);
    assert.equal(third.course_name, '資料庫系統');
});

test('collisions introduced by truncation still preserve distinct IDs', async () => {
    const todos = [1, 2].map(id => ({ ...todo(id), course_name: '🌊'.repeat(200) + id }));
    const p = await popup({ todos, pages: [[course(1), course(2)]] });
    const items = await p.send();
    for (const x of items) {
        assert.equal([...x.course_name].length, 200);
        assert.ok(x.course_name.endsWith('（115-1 資工3B #' + x.course_id + '）'));
    }
});

test('homework has three text rows and midnight uses Taiwan 24-hour time', async () => {
    const p = await popup({ todos: [{ ...todo(1), title: '<b>作業</b>', end_time: '2026-12-22T16:00:00Z' }] });
    assert.deepEqual(Array.from(p.lines[0], el => [el.tag, el.textContent]), [
        ['div', '資料庫系統（115-1 資工3B）'], ['strong', '<b>作業</b>'], ['time', '2026/12/23 00:00']
    ]);
});

test('preview waits through delayed loading and times out a stalled injection', async () => {
    const delayed = await popup({ loadingAttempts: 14 });
    assert.equal((await delayed.send()).length, 1);
    assert.deepEqual(delayed.events, ['input']);
    const stalled = await popup({ stalled: true });
    assert.equal(await stalled.send(), undefined);
    assert.deepEqual(stalled.events, []);
    assert.match(stalled.ui.status.textContent, /未確認收到資料/);
    assert.equal(stalled.ui.send.disabled, false);
});

test('no homework skips lookup, and a redirected preview receives nothing', async () => {
    const empty = await popup({ todos: [{ ...todo(1), type: 'questionnaire' }] });
    assert.equal(empty.calls.length, 1);
    assert.equal(empty.ui.send.disabled, true);
    const p = await popup({ wrongTarget: true });
    assert.equal(await p.send(), undefined);
    assert.deepEqual(p.events, []);
});
