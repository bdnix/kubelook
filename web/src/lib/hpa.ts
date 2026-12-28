import type { K8sObject } from '../state/live';
import { get, getArray, getNumber, getString } from './path';

export interface HpaMetric {
  name: string;
  /** What it is now and what it should be, in the words of the cluster: `61%`, `250m`; empty while not measured. */
  now: string;
  target: string;
  /** Now as a share of the target, when both are of one kind. */
  share: number | undefined;
}

/** Where each type of metric keeps its name and its values. */
const PART: Record<string, string> = {
  Resource: 'resource',
  ContainerResource: 'containerResource',
  Pods: 'pods',
  Object: 'object',
  External: 'external',
};
const VALUES = ['averageUtilization', 'averageValue', 'value'] as const;

function nameOf(m: unknown): string {
  const part = PART[getString(m, 'type')] ?? '';
  const container = getString(m, `${part}.container`);
  const name = getString(m, `${part}.name`) || getString(m, `${part}.metric.name`);
  return container ? `${name} of ${container}` : name;
}

/** What a HorizontalPodAutoscaler (autoscaling/v2) watches, each with its value of now. */
export function hpaMetrics(hpa: K8sObject, quantity: (q: string) => number): HpaMetric[] {
  const current = getArray(hpa, 'status.currentMetrics');
  return getArray(hpa, 'spec.metrics').map((m) => {
    const part = PART[getString(m, 'type')] ?? '';
    const name = nameOf(m);
    const live = current.find((c) => getString(c, 'type') === getString(m, 'type') && nameOf(c) === name);
    const kind = VALUES.find((v) => get(m, `${part}.target.${v}`) !== undefined);
    if (!kind) return { name, now: '', target: '', share: undefined };
    const read = (o: unknown, side: string) =>
      kind === 'averageUtilization'
        ? { text: `${getNumber(o, `${part}.${side}.${kind}`)}%`, n: getNumber(o, `${part}.${side}.${kind}`) }
        : {
            text: String(get(o, `${part}.${side}.${kind}`)),
            n: quantity(String(get(o, `${part}.${side}.${kind}`))),
          };
    const target = read(m, 'target');
    if (live === undefined || get(live, `${part}.current.${kind}`) === undefined)
      return { name, now: '', target: target.text, share: undefined };
    const now = read(live, 'current');
    const share = target.n > 0 && Number.isFinite(now.n) ? now.n / target.n : undefined;
    return { name, now: now.text, target: target.text, share };
  });
}
