import { describe, expect, it } from 'vitest';
import { eventCount, eventMessage, eventSubject, eventTime } from './events';

const modern = {
  eventTime: '2026-12-27T01:00:00Z',
  series: { count: 7, lastObservedTime: '2026-12-27T02:00:00Z' },
  note: 'pulled',
  regarding: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', namespace: 'shop' },
};
const core = {
  lastTimestamp: '2026-12-27T03:00:00Z',
  count: 3,
  message: 'back-off',
  involvedObject: { apiVersion: 'v1', kind: 'Pod', name: 'web-1', namespace: 'shop' },
};

describe('events of both shapes', () => {
  it('have a time, a message and a count', () => {
    expect([modern, core].map(eventTime)).toEqual(['2026-12-27T02:00:00Z', '2026-12-27T03:00:00Z']);
    expect([modern, core].map(eventMessage)).toEqual(['pulled', 'back-off']);
    expect([modern, core].map(eventCount)).toEqual([7, 3]);
    expect(eventCount({ deprecatedCount: 4 })).toBe(4);
    expect(eventCount({})).toBe(1);
  });

  it('name the object they are about, with its group', () => {
    expect(eventSubject(modern)).toEqual({
      group: 'apps',
      kind: 'Deployment',
      name: 'web',
      namespace: 'shop',
    });
    expect(eventSubject(core)).toEqual({ group: '', kind: 'Pod', name: 'web-1', namespace: 'shop' });
  });
});
