import { describe, expect, it } from 'vitest';
import { failedFlux, failedHelm, nodeHealth, notReadyPods, pendingPods } from './triage';

const pod = (name: string, status: Record<string, unknown>, ns = 'shop') => ({
  metadata: { name, namespace: ns },
  status,
});

describe('pendingPods', () => {
  const ev = (podName: string, message: string, at: string, reason = 'FailedScheduling') => ({
    reason,
    message,
    lastTimestamp: at,
    involvedObject: { kind: 'Pod', name: podName, namespace: 'shop' },
  });
  it('joins each pending pod with the latest FailedScheduling event', () => {
    const got = pendingPods(
      [pod('a', { phase: 'Pending' }), pod('b', { phase: 'Pending' }), pod('c', { phase: 'Running' })],
      [
        ev('a', 'old', '2026-11-20T09:00:00Z'),
        ev('a', '0/3 nodes are available', '2026-11-20T09:30:00Z'),
        ev('a', 'ignored', '2026-11-20T09:59:00Z', 'Scheduled'),
      ],
    );
    expect(got).toEqual([
      { name: 'a', namespace: 'shop', message: '0/3 nodes are available' },
      { name: 'b', namespace: 'shop', message: '' },
    ]);
  });
  it('reads events of the events.k8s.io shape', () => {
    const got = pendingPods(
      [pod('a', { phase: 'Pending' })],
      [
        {
          reason: 'FailedScheduling',
          note: 'no nodes',
          eventTime: '2026-11-20T09:00:00Z',
          regarding: { kind: 'Pod', name: 'a', namespace: 'shop' },
        },
      ],
    );
    expect(got[0]?.message).toBe('no nodes');
  });
});

describe('notReadyPods', () => {
  it('lists running pods that are not ready with the failing condition and the containers that are not ready', () => {
    const got = notReadyPods([
      pod('slow', {
        phase: 'Running',
        conditions: [
          { type: 'Ready', status: 'False', message: 'containers with unready status: [app]' },
          { type: 'ContainersReady', status: 'False' },
        ],
        containerStatuses: [
          { name: 'app', ready: false },
          { name: 'side', ready: true },
        ],
      }),
      pod('fine', {
        phase: 'Running',
        conditions: [{ type: 'Ready', status: 'True' }],
        containerStatuses: [{ name: 'a', ready: true }],
      }),
      pod('pending', { phase: 'Pending', conditions: [{ type: 'Ready', status: 'False' }] }),
    ]);
    expect(got).toEqual([
      {
        name: 'slow',
        namespace: 'shop',
        message: 'containers with unready status: [app]',
        containers: ['app'],
        since: 0,
      },
    ]);
  });
  it('falls back to the ContainersReady condition', () => {
    const got = notReadyPods([
      pod('p', {
        phase: 'Running',
        conditions: [{ type: 'ContainersReady', status: 'False', message: 'nope' }],
        containerStatuses: [],
      }),
    ]);
    expect(got[0]?.message).toBe('nope');
  });
});

describe('nodeHealth', () => {
  const node = (ready: string, extra: Record<string, unknown> = {}, pressure: string[] = []) => ({
    spec: extra,
    status: {
      conditions: [{ type: 'Ready', status: ready }, ...pressure.map((t) => ({ type: t, status: 'True' }))],
    },
  });
  it('counts ready, not ready, cordoned and under pressure', () => {
    expect(
      nodeHealth([
        node('True'),
        node('False'),
        node('True', { unschedulable: true }),
        node('True', {}, ['MemoryPressure']),
        node('True', {}, ['DiskPressure', 'PIDPressure']),
      ]),
    ).toEqual({ total: 5, ready: 4, notReady: 1, cordoned: 1, underPressure: 2 });
  });
  it('is zero without nodes', () => {
    expect(nodeHealth([])).toEqual({ total: 0, ready: 0, notReady: 0, cordoned: 0, underPressure: 0 });
  });
});

describe('failure counts', () => {
  it('counts Flux objects whose Ready condition is False', () => {
    expect(
      failedFlux([
        { status: { conditions: [{ type: 'Ready', status: 'False' }] } },
        { status: { conditions: [{ type: 'Ready', status: 'True' }] } },
        {
          spec: { suspend: true },
          status: { conditions: [{ type: 'Ready', status: 'False' }] },
          kind: 'Kustomization',
        },
      ]),
    ).toBe(2);
  });
  it('counts Helm releases that failed or are pending', () => {
    expect(
      failedHelm([
        { status: 'deployed' },
        { status: 'failed' },
        { status: 'pending-upgrade' },
        { status: 'pending-install' },
        { status: 'superseded' },
      ]),
    ).toBe(3);
  });
});
