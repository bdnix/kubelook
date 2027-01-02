import type { Field } from './fields';
import type { K8sObject } from '../state/live';
import { getNumber, getString } from './path';

// Events come in two shapes: events.k8s.io (regarding, note, series) and core (involvedObject, message, count).

/** What the functions below read, of both shapes. */
export const EVENT_FIELDS: readonly Field[] = [
  'type',
  'reason',
  'note',
  'message',
  'eventTime',
  'series',
  'deprecatedLastTimestamp',
  'deprecatedCount',
  'lastTimestamp',
  'count',
  ...['regarding', 'involvedObject'].flatMap((at) =>
    ['apiVersion', 'kind', 'name', 'namespace', 'uid'].map((f) => `${at}.${f}`),
  ),
];

/** When the event was last seen, as a timestamp. */
export function eventTime(e: K8sObject): string {
  return (
    getString(e, 'series.lastObservedTime') ||
    getString(e, 'eventTime') ||
    getString(e, 'deprecatedLastTimestamp') ||
    getString(e, 'lastTimestamp') ||
    getString(e, 'metadata.creationTimestamp')
  );
}

export const eventMessage = (e: K8sObject): string => getString(e, 'note') || getString(e, 'message');

/** How often it happened. */
export const eventCount = (e: K8sObject): number =>
  getNumber(e, 'series.count') || getNumber(e, 'deprecatedCount') || getNumber(e, 'count', 1);

/** The object the event is about. */
export function eventSubject(e: K8sObject): { group: string; kind: string; name: string; namespace: string } {
  const at = e.regarding !== undefined ? 'regarding' : 'involvedObject';
  const version = getString(e, `${at}.apiVersion`);
  return {
    group: version.includes('/') ? (version.split('/')[0] ?? '') : '',
    kind: getString(e, `${at}.kind`),
    name: getString(e, `${at}.name`),
    namespace: getString(e, `${at}.namespace`),
  };
}
