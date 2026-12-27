const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function allows(field: string, value: number, low: number): boolean {
  return field.split(',').some((part) => {
    const [range = '*', step] = part.split('/');
    const [a, b] = range === '*' ? [low, Infinity] : range.split('-').map(Number);
    const from = a ?? low;
    const to = b ?? (step ? Infinity : from);
    return value >= from && value <= to && (value - from) % Number(step ?? 1) === 0;
  });
}

/** The next time a five-field schedule fires, in UTC, within the coming 32 days. */
export function nextRun(schedule: string, now: number): number | undefined {
  const [minute, hour, day, month, weekday] = schedule.trim().split(/\s+/);
  if (!minute || !hour || !day || !month || !weekday) return undefined;
  for (let t = Math.floor(now / 60_000) * 60_000 + 60_000, i = 0; i < 32 * 1440; i++, t += 60_000) {
    const d = new Date(t);
    if (
      allows(minute, d.getUTCMinutes(), 0) &&
      allows(hour, d.getUTCHours(), 0) &&
      allows(day, d.getUTCDate(), 1) &&
      allows(month, d.getUTCMonth() + 1, 1) &&
      allows(weekday, d.getUTCDay(), 0)
    )
      return t;
  }
  return undefined;
}

/** The common schedules in words; others stay as they are written. */
export function inWords(schedule: string): string {
  const [minute = '', hour = '', day, month, weekday = ''] = schedule.trim().split(/\s+/);
  const every = /^\*\/(\d+)$/.exec(minute);
  if (every && hour === '*' && day === '*' && month === '*' && weekday === '*')
    return `Every ${every[1]} minutes`;
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour) || day !== '*' || month !== '*') return schedule;
  const at = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')} UTC`;
  if (weekday === '*') return `Every day at ${at}`;
  return /^[0-6]$/.test(weekday) ? `Every ${NAMES[Number(weekday)]} at ${at}` : schedule;
}
