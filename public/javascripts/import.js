(() => {
    const get = id => document.getElementById(id);
    const payload = get('payload'), list = get('list'), button = get('import-button');
    const feedback = get('feedback'), result = get('result'), refresh = get('refresh-account');
    const calendarButton = get('calendar-button');
    const loginRequiredMessage = '預覽資料已保留，請點「登入後匯入」前往登入。';
    const fields = { id: '作業編號', course_id: '課程編號', course_name: '課程名稱', title: '作業標題', end_time: '截止時間', type: '類型' };
    let items = [], body = null, version = 0;
    let account = null, auth = 'checking', busy = false;
    let imported = false;

    function showFeedback(message) {
        feedback.textContent = message;
        feedback.hidden = !message;
    }

    function renderControls() {
        if (imported) {
            button.disabled = false;
            button.textContent = '關閉視窗';
        } else {
            button.disabled = busy || !body || !items.length || auth === 'checking' || auth === 'error';
            button.textContent = busy ? '匯入中…' : auth === 'anonymous' ? '登入後匯入' : '確認匯入';
        }
        calendarButton.hidden = !imported;
        refresh.disabled = imported || busy || auth === 'checking';
        get('login-note').hidden = auth !== 'anonymous';
    }

    function invalid(field, index) {
        throw new Error(`第 ${index + 1} 筆的${fields[field] ?? '資料'}格式錯誤。`);
    }

    function validateItem(item, index) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) invalid('item', index);
        if (typeof item.type !== 'string' || !item.type.trim()) invalid('type', index);
        if (item.type !== 'homework') return { type: item.type };
        for (const field of ['id', 'course_id']) {
            if (!Number.isSafeInteger(item[field]) || item[field] <= 0) invalid(field, index);
        }
        for (const [field, max] of [['course_name', 200], ['title', 300]]) {
            if (typeof item[field] !== 'string' || !item[field].trim() || [...item[field].trim()].length > max) invalid(field, index);
        }
        // The server remains authoritative for calendar dates and batch conflicts.
        if (typeof item.end_time !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(item.end_time) || !Number.isFinite(Date.parse(item.end_time))) invalid('end_time', index);
        return {
            id: item.id, course_id: item.course_id, course_name: item.course_name.trim(),
            title: item.title.trim(), end_time: item.end_time, type: item.type,
        };
    }

    function receivePayload() {
        version++;
        imported = false;
        items = [];
        body = null;
        list.replaceChildren();
        showFeedback('');
        result.hidden = true;
        result.textContent = '';
        const status = get('status');
        try {
            const raw = JSON.parse(payload.value);
            if (!Array.isArray(raw)) throw new Error('作業資料必須是陣列。');
            if (raw.length > 200) throw new Error('每次最多匯入 200 筆，請減少作業數量。');
            const incoming = raw.map(validateItem);
            const incomingBody = JSON.stringify({ items: incoming });
            if (new TextEncoder().encode(incomingBody).length > 256 * 1024) throw new Error('資料超過 256 KiB，請減少作業數量。');
            for (const item of incoming) {
                const li = document.createElement('li');
                li.textContent = item.type === 'homework'
                    ? `${item.course_name}｜${item.title}｜${new Date(item.end_time).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hourCycle: 'h23' })}`
                    : `${item.type}｜此類型會在匯入時略過`;
                list.append(li);
            }
            items = incoming;
            body = incomingBody;
            status.textContent = items.length ? `已接收 ${items.length} 筆資料。` : '沒有可匯入的作業。';
        } catch (error) {
            status.textContent = '無法預覽資料。';
            showFeedback(error instanceof SyntaxError ? '資料不是有效的 JSON，請重新透過擴充功能取得作業。' : error.message);
        }
        renderControls();
    }

    async function readJson(response) {
        try { return await response.json(); }
        catch { return null; }
    }

    async function checkAccount() {
        auth = 'checking';
        get('account-status').textContent = '正在確認登入狀態…';
        renderControls();
        try {
            const response = await fetch('/user', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10000) });
            const data = await readJson(response);
            if (response.status === 401 || response.status === 403 || (response.ok && data?.userData === null)) {
                account = null;
                auth = 'anonymous';
                get('account-status').textContent = '尚未登入 Deadline Radar，仍可預覽作業。';
            } else {
                if (!response.ok || typeof data?.userData?.email !== 'string' || !data.userData.email.trim()) throw new Error('invalid account');
                account = data.userData.email;
                auth = 'authenticated';
                get('account-status').textContent = `將匯入至：${account}`;
                if (feedback.textContent === loginRequiredMessage) showFeedback('');
            }
        } catch {
            account = null;
            auth = 'error';
            get('account-status').textContent = '無法確認登入狀態，請按「重新檢查登入」。';
        }
        renderControls();
        return account;
    }

    async function showImportError(response, data, requestVersion) {
        const samePreview = requestVersion === version;
        const prefix = samePreview ? '' : '上一批資料：';
        if (response.status === 401) {
            account = null;
            auth = 'anonymous';
            get('account-status').textContent = '登入已過期，請重新登入。';
            showFeedback(loginRequiredMessage);
        } else if (response.status === 403) {
            showFeedback(`${prefix}請求來源驗證失敗，請確認網站網址及伺服器設定。`);
        } else if (response.status === 409) {
            await checkAccount();
            if (auth === 'authenticated') {
                showFeedback('登入帳號已變更，請確認畫面上的帳號後再次匯入。');
            } else if (auth === 'anonymous') {
                showFeedback(loginRequiredMessage);
            }
        } else if (response.status === 400) {
            const index = data?.itemIndex;
            const position = Number.isSafeInteger(index) && index >= 0 ? `第 ${index + 1} 筆` : '匯入資料';
            if (samePreview && Number.isSafeInteger(index) && index >= 0 && index < list.children.length) list.children[index].classList.add('invalid');
            const detail = data?.error === 'BATCH_CONFLICT' ? '有互相衝突的內容' : `的${fields[data?.field] ?? '資料'}格式錯誤`;
            showFeedback(`${prefix}${position}${detail}，請重新取得或修正資料後再匯入。`);
        } else if (response.status === 413) {
            showFeedback(`${prefix}資料超過 200 筆或 256 KiB，請減少作業數量。`);
        } else if (response.status >= 500) {
            showFeedback(`${prefix}匯入未完成，可能已有部分資料寫入。請確認後手動重試。`);
        } else {
            showFeedback(`${prefix}無法匯入資料，請稍後再試。`);
        }
    }

    async function submitImport() {
        if (button.disabled || busy || !body || !items.length) return;
        if (auth === 'anonymous') {
            window.open('/login.html', '_blank', 'noopener');
            return;
        }
        if (auth !== 'authenticated') return;
        const confirmedAccount = account, requestBody = body, requestVersion = version, count = items.length;
        busy = true;
        renderControls();
        showFeedback('');
        result.hidden = true;
        for (const row of list.children) row.classList.remove('invalid');
        let sent = false;
        try {
            const currentAccount = await checkAccount();
            if (!currentAccount) {
                if (auth === 'anonymous') showFeedback(loginRequiredMessage);
                return;
            }
            if (currentAccount !== confirmedAccount) {
                showFeedback('登入帳號已變更，請確認畫面上的帳號後再次匯入。');
                return;
            }
            if (requestVersion !== version) {
                showFeedback('預覽資料已更新，請重新確認後再匯入。');
                return;
            }
            sent = true;
            const response = await fetch('/import/tronclass', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', 'X-Expected-User-Email': confirmedAccount },
                body: requestBody, signal: AbortSignal.timeout(120000),
            });
            const data = await readJson(response);
            if (!response.ok) {
                await showImportError(response, data, requestVersion);
                return;
            }
            if (!['coursesCreated', 'tasksCreated', 'tasksUpdated', 'tasksUnchanged', 'tasksSkipped'].every(key => Number.isSafeInteger(data?.[key]) && data[key] >= 0)) {
                throw new Error('invalid result');
            }
            result.textContent = `匯入成功，共送出 ${count} 筆資料。課程新增 ${data.coursesCreated} 筆；作業新增 ${data.tasksCreated}、更新 ${data.tasksUpdated}、未變更 ${data.tasksUnchanged}、略過 ${data.tasksSkipped} 筆。`;
            result.hidden = false;
            imported = requestVersion === version;
            if (!imported) showFeedback('以上為上一批匯入結果。目前預覽已更新，請重新確認後再匯入。');
        } catch {
            showFeedback(sent ? '未能確認匯入結果，可能已有部分資料寫入。請確認後手動重試。' : '無法確認登入狀態，請重新檢查登入後再試。');
        } finally {
            busy = false;
            renderControls();
        }
    }

    payload.addEventListener('input', receivePayload);
    refresh.addEventListener('click', () => {
        if (!refresh.disabled) return checkAccount();
    });
    button.addEventListener('click', () => {
        if (!imported) return submitImport();
        window.close();
        if (!window.closed) {
            window.setTimeout(() => {
                if (imported && !window.closed) showFeedback('請手動關閉此分頁。');
            }, 250);
        }
    });
    calendarButton.addEventListener('click', () => window.location.assign('/'));
    // The extension may fill the field before this deferred script is ready.
    if (payload.value) receivePayload();
    checkAccount();
})();
