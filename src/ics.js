// iCalendar writer for importing whereabouts into Google/Apple Calendar.
// One event per day, with absolute UTC times, so nothing drifts across daylight-saving changes.
// Coordinates are deliberately left out.

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const utc = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const compact = (iso) => iso.replaceAll('-', '');
const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

const LABEL = { training: 'Training location', overnight: 'Overnight', timeslot: '60-min slot', competition: 'Competition', travel: 'Travel' };

/** Fold to at most 75 bytes per line (RFC 5545) without cutting a character in half. */
export function fold(line) {
  const out = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > 75) { out.push(current); current = ' '; bytes = 1; }
    current += ch;
    bytes += n;
  }
  out.push(current);
  return out.join('\r\n');
}

/**
 * @param {ReturnType<import('./model.js').toDays>} days
 * @param {Date} now timestamp written into each event
 */
export function toICS(days, now) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//whereabouts-cli//EN', 'CALSCALE:GREGORIAN'];
  for (const d of days) {
    lines.push('BEGIN:VEVENT', `UID:${compact(d.date)}-${d.type}-${(d.start ?? 'allday').replace(':', '')}-${encodeURIComponent(d.name)}@whereabouts-cli`, `DTSTAMP:${utc(now)}`);
    if (d.start) {
      const begin = new Date(d.startUtc);
      lines.push(`DTSTART:${utc(begin)}`);
      if (d.minutes) lines.push(`DTEND:${utc(new Date(begin.getTime() + d.minutes * 60000))}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compact(d.date)}`, `DTEND;VALUE=DATE:${compact(nextDay(d.date))}`);
    }
    lines.push(`SUMMARY:${esc(`${LABEL[d.type] ?? d.type}: ${d.name}`)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
