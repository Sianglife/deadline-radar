// Task form values and calendar days always use Taiwan time, regardless of the device time zone.
const taskTime = (() => {
    const taipeiOffset = 8 * 60 * 60 * 1000;

    function toInput(endTime) {
        const instant = new Date(endTime);
        if (!Number.isFinite(instant.getTime())) throw new Error('截止時間格式不正確');
        const local = new Date(instant.getTime() + taipeiOffset).toISOString();
        if (!/^\d{4}-/.test(local)) throw new Error('截止時間超出可編輯範圍');
        return local.slice(0, -1).replace(/\.000$/, '');
    }

    function toEndTime(input) {
        const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?(\.\d{1,3})?$/.exec(input);
        if (!match || (match[3] && !match[2])) throw new Error('請輸入有效的截止時間');
        const local = match[1] + (match[2] || ':00') + (match[3] || '');
        const endTime = local + '+08:00';
        const instant = new Date(endTime);
        if (!Number.isFinite(instant.getTime()) || instant.getUTCFullYear() < 0 || instant.getUTCFullYear() > 9999) {
            throw new Error('請輸入有效的截止時間');
        }
        // Date can normalize impossible dates such as February 30; reject those inputs.
        const expected = local.replace(/\.(\d{1,3})$/, (_, fraction) => '.' + fraction.padEnd(3, '0')).replace(/\.000$/, '');
        if (toInput(endTime) !== expected) throw new Error('請輸入有效的截止時間');
        return endTime;
    }

    function format(endTime) {
        return toInput(endTime).slice(0, 16).replace('T', ' ').replaceAll('-', '/');
    }

    function remainingDays(endTime, now = new Date()) {
        const deadlineDay = toInput(endTime).slice(0, 10);
        const today = toInput(now).slice(0, 10);
        return (Date.parse(deadlineDay + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000;
    }

    return { toInput, toEndTime, format, remainingDays };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = taskTime;
}
