import { selectFields } from '../lib/fields';
import type { K8sObject, LiveEntry, LiveKey } from '../state/live';

/**
 * What the live lists hold in a test that mocks `state/useLive` with this module: the objects by resource, or the word
 * `error` for a list the user may not read.
 */
export const lists: Record<string, K8sObject[] | 'error' | 'loading'> = {};
/** The keys that were asked for. */
export const asked: LiveKey[] = [];

export function resetLists(): void {
  for (const k of Object.keys(lists)) Reflect.deleteProperty(lists, k);
  asked.length = 0;
}

export function useLive(key: LiveKey | undefined): LiveEntry {
  if (!key) return { status: 'loading', items: [] };
  asked.push(key);
  const list = lists[key.resource] ?? [];
  if (typeof list === 'string') return { status: list, items: [] };
  const space = (o: K8sObject) => (o.metadata as { namespace?: string } | undefined)?.namespace;
  return {
    status: 'live',
    items: list
      .filter((o) => !key.namespace || space(o) === key.namespace)
      .map((o) => selectFields(o, key.fields)),
  };
}
export const useRetryLive = () => () => undefined;
