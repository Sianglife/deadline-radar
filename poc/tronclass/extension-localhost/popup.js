
const get = id => document.getElementById(id);
const previewOrigin = new URL(chrome.runtime.getManifest().host_permissions[0]).origin;

let items = [];

// 取得 TronClass 待辦事項
get('fetch').onclick = async () => {
    items = [];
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

            func: async () => {
                const res = await fetch('/api/todos?no-intercept=true');

                if (
                    !res.ok ||
                    !res.headers.get('content-type')?.includes('json')
                ) {
                    throw Error('請確認登入狀態');
                }

                const data = await res.json();

                if (!Array.isArray(data.todo_list)) {
                    throw Error('格式錯誤');
                }

                // 目前只匯入作業，不包含問卷
                return data.todo_list
                    .filter(x => x.type === 'homework')
                    .map(x => ({
                        id: x.id,
                        course_id: x.course_id,
                        course_name: x.course_name,
                        title: x.title,
                        end_time: x.end_time,
                        type: x.type
                    }));
            }
        });

        if (!Array.isArray(r?.result)) {
            throw Error('無法取得資料');
        }

        items = r.result;

        // 顯示作業清單及台灣時間
        for (const x of items) {
            const li = document.createElement('li');

            const deadline = new Date(x.end_time).toLocaleString(
                'zh-TW',
                { timeZone: 'Asia/Taipei' }
            );

            li.textContent = `${x.course_name}｜${x.title}｜${deadline}`;
            get('list').append(li);
        }

        get('status').textContent =
            `取得 ${items.length} 筆作業（不含問卷）`;

        get('send').disabled = !items.length;

    } catch (e) {
        get('status').textContent = e.message;
    }
};

// 將作業資料傳入 Express 提供的預覽頁面
get('send').onclick = async () => {
    get('send').disabled = true;

    try {
        const url = `${previewOrigin}/import.html`;

        const tab = await chrome.tabs.create({
            url,
            active: false
        });

        let delivered = false;

        // 等待頁面載入完成，最多嘗試 30 次
        for (let i = 0; i < 30; i++) {
            try {
                const [r] = await chrome.scripting.executeScript({
                    target: {
                        tabId: tab.id
                    },

                    func: (payload, expectedOrigin) => {
                        if (
                            location.origin !== expectedOrigin ||
                            location.pathname !== '/import.html'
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

                    args: [items, previewOrigin]
                });

                if (r?.result === true) {
                    delivered = true;
                    break;
                }

            } catch (e) {
                // 頁面可能尚未載入，等待後再嘗試
            }

            await new Promise(r => setTimeout(r, 200));
        }

        if (!delivered) {
            throw Error(`無法傳遞資料，請確認 ${previewOrigin}/import.html 可正常開啟`);
        }

        await chrome.tabs.update(tab.id, {
            active: true
        });

        get('status').textContent = '已傳遞至預覽頁';

    } catch (e) {
        get('status').textContent = e.message;
        get('send').disabled = false;
    }
};
