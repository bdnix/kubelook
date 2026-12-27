import { getArray, getString } from './path';
import { parseQuantity } from './quantity';
import type { K8sObject } from '../state/live';

type Resource = 'cpu' | 'memory';

const amounts = (pod: K8sObject, side: 'requests' | 'limits', resource: Resource) =>
  getArray(pod, 'spec.containers').map((c) => parseQuantity(getString(c, `resources.${side}.${resource}`)));

/** What the containers of a pod request together, in cores or bytes; 0 when none does. */
export function requestOf(pod: K8sObject, resource: Resource): number {
  return amounts(pod, 'requests', resource)
    .filter(Number.isFinite)
    .reduce((a, b) => a + b, 0);
}

/** What a pod may use at most: only a pod whose containers all have a limit has one. */
export function limitOf(pod: K8sObject, resource: Resource): number | undefined {
  const all = amounts(pod, 'limits', resource);
  return all.length > 0 && all.every(Number.isFinite) ? all.reduce((a, b) => a + b, 0) : undefined;
}
