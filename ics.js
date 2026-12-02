// Calendar files that Apple Calendar can import. Times are floating: 9:00 means 9:00 wherever the phone is.
const pad = n => String(n).padStart(2, '0');
const text = s => s.replace(/[\u0000-\u0009\u000b-\u001f]/g, '').replace(/[\;,]/g, '\\$&').replace(/\n/g, '\\n');
const enc = new TextEncoder();
// Lines may be at most 75 bytes; longer ones continue after a newline and a space.
function fold(line) {
  let out = '', bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > 74) { out += '\r\n '; bytes = 1; }
    out += ch;
    bytes += n;
  }
  return out;
}
const stamp = (day, time) => `${day.replace(/-/g, '')}T${time.replace(':', '')}00`;

function rule(t) {
  if (t.repeat === 'none') return null;
  const d = Number(t.date.slice(8)), m = Number(t.date.slice(5, 7));
  let r = `FREQ=${t.repeat.toUpperCase()}`;
  // The app uses a month's last day when the date does not exist; this says the same.
  const days = Array.from({ length: d - 27 }, (_, i) => 28 + i).join(',');
  if (t.repeat === 'monthly' && d > 28) r += `;BYMONTHDAY=${days};BYSETPOS=-1`;
  if (t.repeat === 'yearly' && m === 2 && d === 29) r += ';BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1';
  return r;
}

export function toIcs(tasks) {
  const now = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daybook//EN', 'CALSCALE:GREGORIAN'];
  for (const t of tasks) {
    const r = rule(t);
    lines.push('BEGIN:VEVENT', `UID:${t.id}@daybook`, `DTSTAMP:${now}`, `DTSTART:${stamp(t.date, t.time)}`, 'DURATION:PT15M', `SUMMARY:${text(t.title)}`);
    if (t.note) lines.push(`DESCRIPTION:${text(t.note)}`);
    if (r) {
      lines.push('RRULE:' + r);
      if (t.skip.length) lines.push('EXDATE:' + t.skip.map(k => stamp(k, t.time)).join(','));
    }
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(t.title)}`, `TRIGGER:${t.early ? `-PT${t.early}M` : 'PT0S'}`, 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return new Blob([lines.map(fold).join('\r\n') + '\r\n'], { type: 'text/calendar' });
}
