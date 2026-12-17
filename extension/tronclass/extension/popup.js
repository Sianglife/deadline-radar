
const get = id => document.getElementById(id);
const previewOrigin = new URL(chrome.runtime.getManifest().host_permissions[0]).origin;
const deadlineFormatter = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

let items = [];

// executeScript 只複製函式本身。所有同源查詢及暫存資料都留在 TronClass 分頁。
async function collectHomework() {
    if (location.origin !== 'https://tronclass.ntou.edu.tw') return null;

    async function request(path, options = {}, timeout = 10000) {
        const res = await fetch(path, {
            ...options, mode: 'same-origin', signal: AbortSignal.timeout(timeout)
        });
        if (!res.ok || !res.headers.get('content-type')?.includes('json')) {
            throw Error('請確認登入狀態');
        }
        return res.json();
    }

    const data = await request('/api/todos?no-intercept=true');
    if (!Array.isArray(data?.todo_list)) return null;
    const homework = data.todo_list.filter(x => x?.type === 'homework')
        .map(({ id, course_id, course_name, title, end_time, type }) =>
            ({ id, course_id, course_name, title, end_time, type }));
    if (!homework.length) return { homework, metadata: [] };

    const ids = new Set(homework.map(item => item.course_id));
    const missing = new Set([...ids].filter(id => Number.isSafeInteger(id) && id > 0));
    const courses = new Map();
    const deadline = Date.now() + 12000;
    async function lookup(path, options) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;
        try {
            return await request(path, options, Math.min(4000, remaining));
        } catch {
            return null; // 補充資料失敗不能丟失作業
        }
    }

    async function loadCourses() {
        const seen = new Set();
        const size = 10;
        for (let page = 1; missing.size && page <= 50; page++) {
            const result = await lookup('/api/my-courses', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json;charset=UTF-8' },
                body: JSON.stringify({
                    conditions: {
                        status: ['ongoing'], keyword: '', classify_type: 'recently_started',
                        display_studio_list: false
                    },
                    fields: 'id,name,course_code,subject_code,academic_year_id,semester_id,department(id,name),grade(id,name),klass(id,name)',
                    page, page_size: size, showScorePassedStatus: false
                })
            });
            const rows = result?.courses;
            if (!Array.isArray(rows) || !rows.length) break;
            const before = seen.size;
            for (const course of rows) {
                const id = Number(course?.id);
                seen.add(id);
                if (missing.delete(id)) courses.set(id, course);
            }
            const info = result.pagination ?? result;
            const pages = Number(info.total_pages ?? info.page_count ?? info.pages);
            const total = Number(info.total_count ?? info.total);
            if (seen.size === before || info.has_more === false ||
                (pages > 0 && page >= pages) || (total > 0 && seen.size >= total)) break;
            if (!(pages > 0 || total > 0 || info.has_more === true) && rows.length < size) break;
        }

        // 最多三個並行補查，共用同一個迭代器，每個缺漏 ID 只取一次。
        const pending = missing.values();
        async function supplement() {
            for (const id of pending) {
                if (Date.now() >= deadline) break;
                const result = await lookup('/api/courses/' + id +
                    '?fields=id,name,subject_code,academic_year,semester,grade,klass,department(id,name)');
                const course = result?.course ?? result;
                if (Number(course?.id) === id) courses.set(id, course);
            }
        }
        await Promise.all(Array.from({ length: Math.min(3, missing.size) }, supplement));
    }

    const [years, terms] = await Promise.all([
        lookup('/api/my-academic-years?fields=id,name,sort,is_active'),
        lookup('/api/my-semesters?'),
        loadCourses()
    ]);
    function index(rows) {
        return new Map((Array.isArray(rows) ? rows : [])
            .filter(row => Number(row?.id) > 0).map(row => [Number(row.id), row]));
    }
    const yearById = index(years?.academic_years);
    const termById = index(terms?.semesters);
    return { homework, metadata: [...ids].map(id => {
        const c = courses.get(id);
        const year = yearById.get(Number(c?.academic_year_id)) ?? c?.academic_year;
        const term = termById.get(Number(c?.semester_id)) ?? c?.semester;
        const yearId = c?.academic_year_id ?? year?.id;
        const matches = term?.academic_year_id == null || yearId == null ||
            Number(term.academic_year_id) === Number(yearId);
        return {
            id, year: Number(yearId) === 0 ? null : year?.name,
            term: matches && Number(c?.semester_id ?? term?.id) !== 0 ? term?.real_name : null,
            department: c?.department?.name, grade: c?.grade?.name,
            klass: c?.klass?.name, code: c?.subject_code
        };
    }) };
}

function formatCourses(homework, metadata) {
    const clean = value => typeof value === 'string' && !/^(null|undefined)$/i.test(value.trim())
        ? value.trim().replace(/\s+/g, ' ') : '';
    const abbreviations = new Map([['資訊工程學系', '資工']]);
    const originals = new Map();
    for (const x of homework) {
        if (!originals.get(x.course_id)) originals.set(x.course_id, clean(x.course_name));
    }
    const labels = new Map();
    let incomplete = 0;
    function fit(base, detail) {
        const suffix = detail ? '（' + detail + '）' : '';
        return [...base].slice(0, 200 - [...suffix].length).join('').trimEnd() + suffix;
    }
    for (const row of metadata) {
        const { id } = row;
        const [year, term, dept, grade, klass, code] =
            [row.year, row.term, row.department, row.grade, row.klass, row.code].map(clean);
        const period = year && term ? year + '-' + term : '';
        const group = dept && grade && klass ? (abbreviations.get(dept) ?? dept) + grade + klass : '';
        let detail = period ? [period, group].filter(Boolean).join(' ') : code || group;
        // 扣除兩個括號，至少留一個課名字元。
        const oversized = [...detail].length > 197;
        if (oversized) detail = [...period].length <= 197 ? period : '';
        const base = originals.get(id);
        if (!base || !period || !group || oversized) incomplete++;
        const label = fit(base, detail);
        labels.set(id, { base, detail, label, tagged: false });
    }
    // 截短後再比對。加上 ID 後也可能碰到另一門課原本就有的字尾。
    let changed;
    do {
        changed = false;
        const counts = new Map();
        for (const { label } of labels.values()) counts.set(label, (counts.get(label) ?? 0) + 1);
        for (const [id, entry] of labels) {
            if (entry.tagged || counts.get(entry.label) === 1) continue;
            let detail = [entry.detail, '#' + id].filter(Boolean).join(' ');
            if ([...detail].length > 197) {
                detail = '#' + id;
                incomplete++;
            }
            entry.label = fit(entry.base, detail);
            entry.tagged = true;
            changed = true;
        }
    } while (changed);
    for (const item of homework) item.course_name = labels.get(item.course_id).label;
    return incomplete;
}

function updateSend() {
    get('send').disabled = !items.length || (!get('warning').hidden && !get('accept').checked);
}
get('accept').onchange = updateSend;

// 取得 TronClass 待辦事項
get('fetch').onclick = async () => {
    items = [];
    get('fetch').disabled = true;
    get('warning').hidden = true;
    get('accept').checked = false;
    get('status').textContent = '取得作業及課程資訊中…';
    get('send').disabled = true;
    get('list').replaceChildren();

    try {
        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        if (
            !tab?.url ||
            new URL(tab.url).origin !== 'https://tronclass.ntou.edu.tw'
        ) {
            throw Error('請先開啟 TronClass');
        }

        // 在 TronClass 分頁中執行同源 API 請求
        const [r] = await chrome.scripting.executeScript({
            target: {
                tabId: tab.id
            },

            func: collectHomework
        });

        if (!Array.isArray(r?.result?.homework)) {
            throw Error('無法取得資料，請確認 TronClass 登入狀態');
        }

        const incomplete = formatCourses(r.result.homework, r.result.metadata);
        items = r.result.homework;
        get('warning').hidden = !incomplete;

        // 顯示作業清單及台灣時間
        for (const x of items) {
            const li = document.createElement('li');

            const course = document.createElement('div');
            course.className = 'course';
            course.textContent = x.course_name;
            const title = document.createElement('strong');
            title.textContent = x.title;
            const time = document.createElement('time');
            const deadline = new Date(x.end_time);
            time.textContent = Number.isNaN(deadline.getTime())
                ? '截止時間無法顯示' : deadlineFormatter.format(deadline).replace(/\s+/g, ' ');
            li.append(course, title, time);
            get('list').append(li);
        }

        get('status').textContent =
            `取得 ${items.length} 筆作業（不含問卷）`;

        updateSend();

    } catch (e) {
        get('status').textContent = e.message;
    } finally {
        get('fetch').disabled = false;
    }
};

// 將作業資料傳入 Express 提供的預覽頁面
get('send').onclick = async () => {
    if (get('send').disabled || (!get('warning').hidden && !get('accept').checked)) return;
    get('fetch').disabled = true;
    get('accept').disabled = true;
    get('send').disabled = true;

    const waitMs = 60000;
    const expiresAt = Date.now() + waitMs;
    const expired = Symbol('preview timeout');
    let timer;
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve(expired), waitMs);
    });
    get('status').textContent = '等待預覽頁載入並接收資料，最長 60 秒。請保持擴充功能視窗開啟。';
    const failure = '預覽頁未確認收到資料。若分頁已開啟，請確認網站載入完成後再按匯入重試。';
    try {
        const url = `${previewOrigin}/import.html`;

        const tab = await Promise.race([timeout, chrome.tabs.create({
            url,
            active: false
        })]);
        if (tab === expired) throw Error(failure);

        let delivered = false;

        // 只檢查既有分頁是否就緒，不額外向網站送出請求。
        while (Date.now() < expiresAt) {
            try {
                const result = await Promise.race([timeout, chrome.scripting.executeScript({
                    target: {
                        tabId: tab.id
                    },

                    func: (payload, expectedOrigin, expiresAt) => {
                        if (
                            location.origin !== expectedOrigin ||
                            location.pathname !== '/import.html' ||
                            document.readyState !== 'complete' ||
                            Date.now() >= expiresAt
                        ) {
                            return false;
                        }

                        const field = document.getElementById('payload');

                        if (!field) {
                            return false;
                        }

                        field.value = JSON.stringify(payload);
                        field.dispatchEvent(new Event('input'));

                        return true;
                    },

                    args: [items, previewOrigin, expiresAt]
                })]);
                if (result === expired) break;

                if (result[0]?.result === true) {
                    delivered = true;
                    break;
                }

            } catch (e) {
                // 頁面可能尚未載入，等待後再嘗試
            }

            if (await Promise.race([timeout, new Promise(resolve => setTimeout(resolve, 500))]) === expired) break;
        }

        if (!delivered) {
            throw Error(failure);
        }

        await chrome.tabs.update(tab.id, {
            active: true
        });

        get('status').textContent = '已傳遞至預覽頁';

    } catch (e) {
        get('status').textContent = e.message;
        updateSend();
    } finally {
        clearTimeout(timer);
        get('fetch').disabled = false;
        get('accept').disabled = false;
    }
};
