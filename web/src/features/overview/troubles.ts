import { conditionStatus } from '../../kinds/columns';
import type { Severity } from '../../kinds/types';
import { get, getArray, getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { podStatusOf } from '../details/PodRows';
import { notReadyPods, pendingPods } from './triage';

export interface Trouble {
  kind: 'Pod' | 'Node';
  /** The workload the pods belong to, or the node. */
  name: string;
  namespace: string;
  /** One of the pods, to open. */
  example: string;
  count: number;
  reason: string;
  severity: Severity;
  message: string;
  /** The creation of the oldest of the pods. */
  since: string;
}

/** The workload a pod belongs to, by its owner; the Deployment for a pod of its ReplicaSet. */
export function workloadOf(pod: K8sObject): string {
  const owner = getArray(pod, 'metadata.ownerReferences').find((o) => get(o, 'controller') === true);
  const name = getString(owner, 'name');
  if (getString(owner, 'kind') === 'ReplicaSet') return name.replace(/-[^-]+$/, '');
  return name || getString(pod, 'metadata.name');
}

/** What the kubelet or the last run says about a pod that fails. */
function why(pod: K8sObject): string {
  const all = [
    ...getArray(pod, 'status.initContainerStatuses'),
    ...getArray(pod, 'status.containerStatuses'),
  ];
  for (const path of ['state.waiting.message', 'state.terminated.message', 'lastState.terminated.message'])
    for (const c of all) if (getString(c, path)) return getString(c, path);
  return getString(pod, 'status.message');
}

/** A pod that just started is not ready for a moment. */
const SETTLING_MS = 60_000;

/** What is wrong, one entry per workload and reason: ten crashing pods of a Deployment are one problem. */
export function troubles(pods: K8sObject[], nodes: K8sObject[], events: K8sObject[], now: number): Trouble[] {
  const found = new Map<string, Trouble>();
  for (const n of nodes) {
    if (conditionStatus('Ready')(n) === 'True') continue;
    const name = getString(n, 'metadata.name');
    const ready = getArray(n, 'status.conditions').find((c) => getString(c, 'type') === 'Ready');
    found.set(`node/${name}`, {
      kind: 'Node',
      name,
      namespace: '',
      example: name,
      count: 1,
      reason: 'Not ready',
      severity: 'error',
      message: getString(ready, 'message'),
      since: '',
    });
  }
  const id = (r: { name: string; namespace: string }) => `${r.namespace}/${r.name}`;
  const waiting = new Map(pendingPods(pods, events).map((p) => [id(p), p.message]));
  const unready = new Map(notReadyPods(pods).map((p) => [id(p), p]));
  const add = (pod: K8sObject, reason: string, severity: Severity, message: string) => {
    const [name, namespace] = [workloadOf(pod), getString(pod, 'metadata.namespace')];
    const since = getString(pod, 'metadata.creationTimestamp');
    const key = `${namespace}/${name}/${reason}`;
    const known = found.get(key);
    if (known) {
      known.count++;
      if (since && since < known.since) known.since = since;
      return;
    }
    const example = getString(pod, 'metadata.name');
    found.set(key, { kind: 'Pod', name, namespace, example, count: 1, reason, severity, message, since });
  };
  for (const pod of pods) {
    const key = `${getString(pod, 'metadata.namespace')}/${getString(pod, 'metadata.name')}`;
    const status = podStatusOf(pod);
    if (status.severity === 'error') {
      add(pod, status.text, 'error', why(pod));
      continue;
    }
    if (waiting.has(key)) {
      if (now - Date.parse(getString(pod, 'metadata.creationTimestamp')) > SETTLING_MS)
        add(pod, 'Pending', 'warning', waiting.get(key) ?? '');
      continue;
    }
    const u = unready.get(key);
    if (u && now - u.since > SETTLING_MS)
      add(
        pod,
        'Not ready',
        'warning',
        [u.message, u.containers.length > 0 && `not ready: ${u.containers.join(', ')}`]
          .filter(Boolean)
          .join('; '),
      );
  }
  const order: Severity[] = ['error', 'warning'];
  return [...found.values()].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}
