// Require seconds, an explicit time zone, and at most millisecond precision.
const deadlineFormat = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function parseDeadline(value) {
    if (typeof value !== 'string') return null;

    const match = deadlineFormat.exec(value);
    if (!match) return null;

    // Check the calendar date before Date can normalize it (e.g. February 30).
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (day > daysInMonth[month - 1]) return null;

    const deadline = new Date(value);
    if (Number.isNaN(deadline.getTime())) return null;

    // The UTC response must retain RFC 3339's four-digit year after offset conversion.
    const utcYear = deadline.getUTCFullYear();
    if (utcYear < 0 || utcYear > 9999) return null;

    return deadline;
}

module.exports = parseDeadline;
