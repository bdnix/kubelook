import { conditionStatus } from '../../kinds/columns';
import { eventMessage, eventSubject, eventTime } from '../../lib/events';
import { getArray, getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';

export interface PodRef {
  name: string;
  namespace: string;
}

export interface PendingPod extends PodRef {
  message: string;
}

export interface NotReadyPod extends PodRef {
  message: string;
  containers: string[];
  /** When it stopped being ready, in milliseconds; 0 when not known. */
  since: number;
}

const ref = (p: K8sObject): PodRef => ({
  name: getString(p, 'metadata.name'),
  namespace: getString(p, 'metadata.namespace'),
});

const when = (e: K8sObject) => Date.parse(eventTime(e)) || 0;

/** Pending pods, each with the message of its latest FailedScheduling event. */
export function pendingPods(pods: K8sObject[], events: K8sObject[]): PendingPod[] {
  const scheduling = events.filter((e) => getString(e, 'reason') === 'FailedScheduling');
  return pods
    .filter((p) => getString(p, 'status.phase') === 'Pending')
    .map((p) => {
      const r = ref(p);
      const latest = scheduling
        .filter(
          (e) =>
            eventSubject(e).name === r.name && (eventSubject(e).namespace || r.namespace) === r.namespace,
        )
        .sort((a, b) => when(b) - when(a))[0];
      return { ...r, message: latest ? eventMessage(latest) : '' };
    });
}

/** Running pods that are not ready: the failing condition's message and the containers that are not ready. */
export function notReadyPods(pods: K8sObject[]): NotReadyPod[] {
  const out: NotReadyPod[] = [];
  for (const p of pods) {
    if (getString(p, 'status.phase') !== 'Running') continue;
    const conditions = getArray(p, 'status.conditions');
    const failing = ['Ready', 'ContainersReady']
      .map((t) => conditions.find((c) => getString(c, 'type') === t && getString(c, 'status') === 'False'))
      .find((c) => c !== undefined);
    if (!failing) continue;
    out.push({
      ...ref(p),
      message: getString(failing, 'message'),
      since: Date.parse(getString(failing, 'lastTransitionTime')) || 0,
      containers: getArray(p, 'status.containerStatuses')
        .filter((c) => (c as { ready?: unknown }).ready === false)
        .map((c) => getString(c, 'name')),
    });
  }
  return out;
}

export interface NodeCounts {
  total: number;
  ready: number;
  notReady: number;
  cordoned: number;
  underPressure: number;
}

const PRESSURE = ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'NetworkUnavailable'];

export function nodeHealth(nodes: K8sObject[]): NodeCounts {
  const c: NodeCounts = { total: nodes.length, ready: 0, notReady: 0, cordoned: 0, underPressure: 0 };
  for (const n of nodes) {
    if (conditionStatus('Ready')(n) === 'True') c.ready++;
    else c.notReady++;
    if ((n.spec as { unschedulable?: unknown } | undefined)?.unschedulable === true) c.cordoned++;
    if (PRESSURE.some((t) => conditionStatus(t)(n) === 'True')) c.underPressure++;
  }
  return c;
}

/** Flux objects whose Ready condition is False. */
export function failedFlux(objects: K8sObject[]): number {
  return objects.filter((o) => conditionStatus('Ready')(o) === 'False').length;
}

/** Helm releases that failed or are in a pending state. */
export function failedHelm(releases: { status: string }[]): number {
  return releases.filter((r) => r.status === 'failed' || r.status.startsWith('pending-')).length;
}
