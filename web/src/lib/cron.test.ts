import { describe, expect, it, test } from 'vitest';
import { inWords, nextRun } from './cron';

const at = (s: string) => Date.parse(s);
const next = (schedule: string, now: string, zone?: string) => {
  const t = nextRun(schedule, at(now), zone);
  return t === undefined ? undefined : new Date(t).toISOString().slice(0, 16);
};

describe('nextRun', () => {
  test.each([
    ['*/10 * * * *', '2026-12-27T03:22:30Z', '2026-12-27T03:30'],
    ['*/10 * * * *', '2026-12-27T03:30:00Z', '2026-12-27T03:40'],
    ['15 2 * * *', '2026-12-27T03:00:00Z', '2026-12-28T02:15'],
    ['0 6 * * 1', '2026-12-27T03:00:00Z', '2026-12-28T06:00'],
    ['0 6 * * MON-FRI', '2026-12-25T07:00:00Z', '2026-12-28T06:00'],
    ['0 0 * * 7', '2026-12-26T03:00:00Z', '2026-12-27T00:00'],
    ['5,35 1-3/2 * * *', '2026-12-27T01:10:00Z', '2026-12-27T01:35'],
    ['0 0 1 jan *', '2026-12-27T00:00:00Z', '2027-01-01T00:00'],
    ['@daily', '2026-12-27T00:00:00Z', '2026-12-28T00:00'],
    ['0 0 29 2 *', '2026-12-27T00:00:00Z', undefined],
    // with both days given, either is enough
    ['0 0 13 * 5', '2026-12-27T00:00:00Z', '2027-01-01T00:00'],
  ])('%s after %s', (schedule, now, want) => {
    expect(next(schedule, now)).toBe(want);
  });

  it('follows the time zone, also through a change of the clocks', () => {
    expect(next('0 9 * * *', '2026-12-27T00:00:00Z', 'America/New_York')).toBe('2026-12-27T14:00');
    expect(next('0 9 * * *', '2026-07-01T00:00:00Z', 'America/New_York')).toBe('2026-07-01T13:00');
    expect(next('30 0 * * *', '2026-12-27T00:00:00Z', 'Asia/Kolkata')).toBe('2026-12-27T19:00');
  });

  it.each([
    '',
    '* * * *',
    '61 * * * *',
    '* 25 * * *',
    '*/0 * * * *',
    '5-1 * * * *',
    'a * * * *',
    '* * * * noon',
  ])('does not guess for %j', (schedule) => expect(nextRun(schedule, 0)).toBeUndefined());

  it('does not guess for a zone it does not know', () => {
    expect(nextRun('* * * * *', 0, 'Mars/Olympus')).toBeUndefined();
  });
});

test.each([
  ['* * * * *', 'Every minute'],
  ['*/10 * * * *', 'Every 10 minutes'],
  ['0 * * * *', 'Every hour'],
  ['5 * * * *', 'Every hour at :05'],
  ['15 2 * * *', 'Every day at 02:15 UTC'],
  ['0 6 * * 1', 'Every Monday at 06:00 UTC'],
  ['0 6 * * 7', 'Every Sunday at 06:00 UTC'],
  ['@weekly', 'Every Sunday at 00:00 UTC'],
  ['0 6 1 * *', '0 6 1 * *'],
  ['0 6 * * 1-5', '0 6 * * 1-5'],
  ['not a schedule', 'not a schedule'],
])('%s reads as %s', (schedule, words) => {
  expect(inWords(schedule)).toBe(words);
});

test('names the time zone', () => {
  expect(inWords('0 6 * * *', 'Europe/Berlin')).toBe('Every day at 06:00 Europe/Berlin');
});
