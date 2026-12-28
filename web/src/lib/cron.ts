const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MACROS: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LOOK_AHEAD_DAYS = 366;

type Field = (value: number) => boolean;

/** One field of a schedule: lists, ranges, steps and, where given, names. Undefined when it is not valid. */
function field(text: string, low: number, high: number, names: string[] = [], base = 0): Field | undefined {
  const number = (s: string) => {
    const named = names.indexOf(s.slice(0, 3).toLowerCase());
    return named >= 0 ? named + base : /^\d+$/.test(s) ? Number(s) : NaN;
  };
  const allowed = new Set<number>();
  for (const part of text.split(',')) {
    const [range = '', step] = part.split('/');
    const every = step === undefined ? 1 : number(step);
    const [a = '', b] = range.split('-');
    const from = a === '*' || a === '?' ? low : number(a);
    const to = b !== undefined ? number(b) : a === '*' || a === '?' || step !== undefined ? high : from;
    if (!(every > 0) || !(from >= low) || !(to <= high) || !(from <= to)) return undefined;
    for (let v = from; v <= to; v += every) allowed.add(v);
  }
  return (v) => allowed.has(v);
}

function parse(schedule: string) {
  const fields = (MACROS[schedule.trim()] ?? schedule).trim().split(/\s+/);
  const [minute = '', hour = '', day = '', month = '', weekday = ''] = fields;
  if (fields.length !== 5) return undefined;
  const short = DAYS.map((d) => d.slice(0, 3).toLowerCase());
  const m = field(minute, 0, 59);
  const h = field(hour, 0, 23);
  const d = field(day, 1, 31);
  const mo = field(month, 1, 12, MONTHS, 1);
  const w = field(weekday, 0, 7, short);
  if (!m || !h || !d || !mo || !w) return undefined;
  const any = (s: string) => s.startsWith('*') || s === '?';
  // Cron's own rule: with both days given, either is enough.
  const on: (date: number, week: number) => boolean =
    any(day) || any(weekday)
      ? (date, week) => d(date) && (w(week) || (week === 0 && w(7)))
      : (date, week) => d(date) || w(week) || (week === 0 && w(7));
  return { minute, hour, day, month, weekday, m, h, mo, on };
}

/** How far the wall clock of a time zone is ahead of UTC at a moment, in milliseconds. */
function offsetOf(zone: string): (at: number) => number {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  });
  return (at) => {
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return (
      Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day, p.hour, p.minute) - Math.floor(at / MINUTE) * MINUTE
    );
  };
}

/**
 * The next time a schedule fires, within a year. `zone` is the CronJob's time zone; without one Kubernetes uses that of
 * its controller, which is UTC as a rule. Undefined when the schedule or the zone is not understood.
 */
export function nextRun(schedule: string, now: number, zone = 'UTC'): number | undefined {
  const s = parse(schedule);
  if (!s) return undefined;
  let offset: (at: number) => number;
  try {
    offset = offsetOf(zone);
  } catch {
    return undefined;
  }
  const first = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  // Hour by hour: the offset holds within a quarter of an hour, and most hours are ruled out at once.
  for (let hour = Math.floor(first / HOUR) * HOUR; hour < first + LOOK_AHEAD_DAYS * 24 * HOUR; hour += HOUR) {
    for (let quarter = hour; quarter < hour + HOUR; quarter += 15 * MINUTE) {
      const start = new Date(quarter + offset(quarter));
      if (
        !s.mo(start.getUTCMonth() + 1) ||
        !s.on(start.getUTCDate(), start.getUTCDay()) ||
        !s.h(start.getUTCHours())
      )
        continue;
      for (let i = 0; i < 15; i++)
        if (quarter + i * MINUTE >= first && s.m(start.getUTCMinutes() + i)) return quarter + i * MINUTE;
    }
  }
  return undefined;
}

/** The common schedules in words; others stay as they are written. */
export function inWords(schedule: string, zone = 'UTC'): string {
  const s = parse(schedule);
  if (!s) return schedule;
  const { minute, hour, day, month, weekday } = s;
  const everyDay = day === '*' && month === '*';
  const every = /^\*\/(\d+)$/.exec(minute);
  if (everyDay && weekday === '*' && hour === '*') {
    if (minute === '*') return 'Every minute';
    if (every) return `Every ${every[1]} minutes`;
    if (/^\d+$/.test(minute))
      return minute === '0' ? 'Every hour' : `Every hour at :${minute.padStart(2, '0')}`;
  }
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour) || !everyDay) return schedule;
  const at = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')} ${zone}`;
  if (weekday === '*') return `Every day at ${at}`;
  return /^[0-7]$/.test(weekday) ? `Every ${DAYS[Number(weekday) % 7]} at ${at}` : schedule;
}
