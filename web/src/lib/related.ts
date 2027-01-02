import { eventTime } from './events';
import type { Field } from './fields';
import { getArray, getString } from './path';
import { matchSelector, type LabelSelector } from './selectors';
import type { K8sObject } from '../state/live';

const uidOf = (o: K8sObject) => getString(o, 'metadata.uid');

/** Objects whose `ownerReferences` point at `uid`. */
export function childrenOf(uid: string, candidates: K8sObject[]): K8sObject[] {
  if (uid === '') return [];
  return candidates.filter((c) =>
    getArray(c, 'metadata.ownerReferences').some((r) => getString(r, 'uid') === uid),
  );
}

/** Pods a Service routes to: those in its namespace whose labels match its selector. Without a selector, none. */
export function podsForService(service: K8sObject, pods: K8sObject[]): K8sObject[] {
  const selector = (service as { spec?: { selector?: Record<string, string> } }).spec?.selector;
  if (!selector || Object.keys(selector).length === 0) return [];
  const ns = getString(service, 'metadata.namespace');
  return pods.filter(
    (p) =>
      getString(p, 'metadata.namespace') === ns &&
      matchSelector(
        { matchLabels: selector } satisfies LabelSelector,
        (p as { metadata?: { labels?: Record<string, string> } }).metadata?.labels,
      ),
  );
}

/** What `servicesOfIngress` reads. */
export const INGRESS_SERVICES: readonly Field[] = ['spec.defaultBackend', 'spec.rules.http'];

/** The Services an Ingress sends traffic to, by name (default backend and every rule path). */
export function servicesOfIngress(ingress: K8sObject): string[] {
  const names = new Set<string>();
  const add = (n: string) => {
    if (n !== '') names.add(n);
  };
  add(getString(ingress, 'spec.defaultBackend.service.name'));
  for (const rule of getArray(ingress, 'spec.rules')) {
    for (const path of getArray(rule, 'http.paths')) add(getString(path, 'backend.service.name'));
  }
  return [...names].sort();
}

/** What `podsMountingClaim` reads. */
export const CLAIM_USERS: readonly Field[] = ['spec.volumes.persistentVolumeClaim.claimName'];

/** Pods that mount the PersistentVolumeClaim, in the claim's namespace. */
export function podsMountingClaim(claim: K8sObject, pods: K8sObject[]): K8sObject[] {
  const name = getString(claim, 'metadata.name');
  const ns = getString(claim, 'metadata.namespace');
  return pods.filter(
    (p) =>
      getString(p, 'metadata.namespace') === ns &&
      getArray(p, 'spec.volumes').some((v) => getString(v, 'persistentVolumeClaim.claimName') === name),
  );
}

/** What `podsUsingConfigMap` reads. */
export const CONFIG_MAP_USERS: readonly Field[] = [
  'spec.volumes.configMap.name',
  'spec.volumes.projected.sources.configMap.name',
  ...['spec.containers', 'spec.initContainers'].flatMap((c) => [
    `${c}.envFrom.configMapRef.name`,
    `${c}.env.valueFrom.configMapKeyRef.name`,
  ]),
];

/** Pods that read the ConfigMap: as a volume, or as environment variables of a container. */
export function podsUsingConfigMap(map: K8sObject, pods: K8sObject[]): K8sObject[] {
  const name = getString(map, 'metadata.name');
  const ns = getString(map, 'metadata.namespace');
  const inVolume = (v: unknown) =>
    getString(v, 'configMap.name') === name ||
    getArray(v, 'projected.sources').some((s) => getString(s, 'configMap.name') === name);
  const inEnv = (c: unknown) =>
    getArray(c, 'envFrom').some((e) => getString(e, 'configMapRef.name') === name) ||
    getArray(c, 'env').some((e) => getString(e, 'valueFrom.configMapKeyRef.name') === name);
  return pods.filter(
    (p) =>
      getString(p, 'metadata.namespace') === ns &&
      (getArray(p, 'spec.volumes').some(inVolume) ||
        [...getArray(p, 'spec.containers'), ...getArray(p, 'spec.initContainers')].some(inEnv)),
  );
}

/** Pods selected by a workload's `spec.selector`. */
export function podsOfWorkload(workload: K8sObject, pods: K8sObject[]): K8sObject[] {
  const selector = (workload as { spec?: { selector?: LabelSelector } }).spec?.selector;
  const ns = getString(workload, 'metadata.namespace');
  if (!selector) return [];
  return pods.filter(
    (p) =>
      getString(p, 'metadata.namespace') === ns &&
      matchSelector(selector, (p as { metadata?: { labels?: Record<string, string> } }).metadata?.labels),
  );
}

/** Events about the object: `regarding` (events.k8s.io) or `involvedObject` (core), newest first. */
export function eventsFor(uid: string, events: K8sObject[]): K8sObject[] {
  const time = (e: K8sObject) => Date.parse(eventTime(e)) || 0;
  return events
    .filter(
      (e) =>
        uid !== '' && (getString(e, 'regarding.uid') === uid || getString(e, 'involvedObject.uid') === uid),
    )
    .sort((a, b) => time(b) - time(a));
}

export { uidOf };
