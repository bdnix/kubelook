import { describe, expect, it } from 'vitest';
import { troubles, workloadOf } from './troubles';

const now = Date.parse('2026-12-27T10:00:00Z');
const old = '2026-12-27T09:00:00Z';
const pod = (name: string, status: object, over: object = {}) => ({
  metadata: {
    name,
    namespace: 'shop',
    creationTimestamp: old,
    ownerReferences: [{ kind: 'ReplicaSet', name: name.replace(/-[^-]+$/, ''), controller: true }],
    ...over,
  },
  status,
});
const waiting = (reason: string, message?: string) => ({
  phase: 'Running',
  containerStatuses: [{ name: 'app', ready: false, state: { waiting: { reason, message } } }],
});
const unready = (since: string) => ({
  phase: 'Running',
  conditions: [{ type: 'Ready', status: 'False', message: 'not ready', lastTransitionTime: since }],
  containerStatuses: [{ name: 'app', ready: false, state: { running: {} } }],
});

describe('troubles', () => {
  it('is one entry per workload and reason, the worst first, with the oldest pod', () => {
    const got = troubles(
      [
        pod('slow-1-a', unready(old)),
        pod('web-1-a', waiting('CrashLoopBackOff', 'back-off 5m')),
        pod('web-1-b', waiting('CrashLoopBackOff'), { creationTimestamp: '2026-12-27T08:00:00Z' }),
        pod('web-1-c', waiting('ImagePullBackOff')),
      ],
      [],
      [],
      now,
    );
    expect(got.map((t) => [t.name, t.reason, t.count, t.severity])).toEqual([
      ['web', 'CrashLoopBackOff', 2, 'error'],
      ['web', 'ImagePullBackOff', 1, 'error'],
      ['slow', 'Not ready', 1, 'warning'],
    ]);
    expect(got[0]).toMatchObject({
      message: 'back-off 5m',
      since: '2026-12-27T08:00:00Z',
      example: 'web-1-a',
    });
    expect(got[2]?.message).toBe('not ready; not ready: app');
  });

  it('says why a pod waits for a node, and what killed one', () => {
    const got = troubles(
      [
        pod('gpu-1-a', { phase: 'Pending' }),
        pod('dead-1-a', { phase: 'Failed', reason: 'Evicted', message: 'low on memory' }),
      ],
      [],
      [
        {
          reason: 'FailedScheduling',
          note: '0/2 nodes are available',
          regarding: { kind: 'Pod', name: 'gpu-1-a', namespace: 'shop' },
        },
      ],
      now,
    );
    expect(got.map((t) => [t.name, t.reason, t.message])).toEqual([
      ['dead', 'Evicted', 'low on memory'],
      ['gpu', 'Pending', '0/2 nodes are available'],
    ]);
  });

  it('names the nodes that are not ready', () => {
    const node = (name: string, status: string) => ({
      metadata: { name },
      status: { conditions: [{ type: 'Ready', status, message: 'runtime is down' }] },
    });
    const got = troubles([], [node('n1', 'True'), node('n2', 'False')], [], now);
    expect(got).toEqual([
      expect.objectContaining({ kind: 'Node', name: 'n2', reason: 'Not ready', message: 'runtime is down' }),
    ]);
  });

  it('leaves out what runs, what is done and what has only just started', () => {
    const justNow = '2026-12-27T09:59:30Z';
    const got = troubles(
      [
        pod('fine-1-a', { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }] }),
        pod('job-a', { phase: 'Succeeded' }),
        pod('new-1-a', unready(justNow)),
        pod('newer-1-a', { phase: 'Pending' }, { creationTimestamp: justNow }),
      ],
      [],
      [],
      now,
    );
    expect(got).toEqual([]);
  });
});

it('a pod belongs to the Deployment of its ReplicaSet, to its other owner, or to itself', () => {
  const owned = (ownerReferences: object[]) => workloadOf({ metadata: { name: 'p', ownerReferences } });
  expect(owned([{ kind: 'ReplicaSet', name: 'web-6f9c', controller: true }])).toBe('web');
  expect(owned([{ kind: 'StatefulSet', name: 'postgres', controller: true }])).toBe('postgres');
  expect(owned([])).toBe('p');
});
