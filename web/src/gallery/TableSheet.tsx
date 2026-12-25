import { Table } from '../components/Table';
import { podsKind } from '../kinds/core/pods';
import type { K8sObject } from '../state/live';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function pod(name: string, node: string, minutes: number, restarts = 0, waiting?: string): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, namespace: 'shop', uid: name, creationTimestamp: ago(minutes) },
    spec: { nodeName: node, containers: [{ name: 'app' }] },
    status: {
      phase: waiting ? 'Pending' : 'Running',
      containerStatuses: [
        {
          name: 'app',
          ready: !waiting,
          restartCount: restarts,
          state: waiting ? { waiting: { reason: waiting } } : { running: {} },
        },
      ],
    },
  };
}

const PODS = [
  pod('orders-7d4f9b6c5-x2kqp', 'node-a1', 3 * 1440),
  pod('orders-7d4f9b6c5-m8wzr', 'node-a2', 3 * 1440),
  pod('web-6f8d2c4b7-q9tll', 'node-a1', 41, 14, 'CrashLoopBackOff'),
  pod('web-6f8d2c4b7-h4fpn', 'node-b1', 2 * 1440),
  pod('worker-5c2b1d8e9-7nvjq', 'node-b2', 5 * 1440, 2),
  pod('payment-gateway-84c6f-tz5rd', 'node-a2', 12 * 1440),
  pod('mailer-6b9f7d5c8-ds4wk', 'node-a1', 7, 0, 'ImagePullBackOff'),
  pod('redis-0', 'node-a2', 21 * 1440, 1),
];

/** The real table with the app's pod columns, as the pods list shows it. */
export function TableSheet() {
  return (
    <Table
      label="Pods"
      columns={podsKind.columns}
      rows={PODS}
      getKey={(r) => String((r.metadata as { uid: string }).uid)}
      now={NOW}
      statusOf={podsKind.status}
      viewportHeight={PODS.length * 32}
    />
  );
}
