import { useQuery } from '@tanstack/react-query';
import { collectPaths } from '../lib/filter/paths';
import { getString } from '../lib/path';
import type { K8sObject } from '../state/live';
import type { ApiClient } from './client';
import { useApi } from './context';

// A list has only the fields it shows. What needs whole objects reads them here, at the moment it needs them.

/** A kind as the API addresses it. */
export interface Resource {
  cluster: string;
  group: string;
  version: string;
  resource: string;
}

interface Page {
  items: K8sObject[];
  continue: string;
}

/** As many objects as the server sends at once. */
const PAGE = 500;
/** From so many objects the filter learns which fields the kind has. */
const SAMPLE = 20;

const pathOf = (r: Resource) =>
  `/clusters/${encodeURIComponent(r.cluster)}/resources/${r.group || 'core'}/${r.version}/${r.resource}`;

function page(api: ApiClient, r: Resource, query: Record<string, string>): Promise<Page> {
  return api.get<Page>(`${pathOf(r)}?${new URLSearchParams(query).toString()}`);
}

const idOf = (o: K8sObject) =>
  getString(o, 'metadata.uid') || `${getString(o, 'metadata.namespace')}/${getString(o, 'metadata.name')}`;

/** The whole objects behind the rows of a list, in their order. One that is gone by now is left out. */
export async function wholeObjects(
  api: ApiClient,
  r: Resource,
  /** Those the list was read from; the empty string for all. */
  namespaces: string[],
  rows: K8sObject[],
): Promise<K8sObject[]> {
  const found = new Map<string, K8sObject>();
  const missing = new Set(rows.map(idOf));
  for (const namespace of namespaces) {
    let next: string | undefined;
    while (next !== '' && missing.size > 0) {
      const p: Page = await page(api, r, {
        limit: String(PAGE),
        ...(namespace && { namespace }),
        ...(next && { continue: next }),
      });
      for (const o of p.items) if (missing.delete(idOf(o))) found.set(idOf(o), o);
      next = p.continue;
    }
  }
  return rows.flatMap((o) => {
    const whole = found.get(idOf(o));
    return whole ? [whole] : [];
  });
}

/** One whole object, read when `enabled`. */
export function useWholeObject(r: Resource, row: K8sObject, enabled: boolean) {
  const api = useApi();
  const name = getString(row, 'metadata.name');
  const namespace = getString(row, 'metadata.namespace');
  return useQuery({
    queryKey: ['object', r.cluster, r.group, r.resource, namespace, name, getString(row, 'metadata.uid')],
    enabled,
    retry: false,
    gcTime: 0,
    queryFn: () =>
      api.get<K8sObject>(
        `${pathOf(r)}/${encodeURIComponent(name)}${namespace && `?${new URLSearchParams({ namespace }).toString()}`}`,
      ),
  });
}

/** Suggested until the objects are read. Without any, the browser would not show that there are suggestions. */
const ALWAYS_THERE = ['metadata.name'];

/** The fields to suggest in the filter of a list, from its first objects. */
export function usePaths(r: Resource, kind: string, namespace: string, enabled: boolean): string[] {
  const api = useApi();
  const { data } = useQuery({
    queryKey: ['paths', r.cluster, r.group, r.resource, namespace],
    enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { items } = await page(api, r, { limit: String(SAMPLE), ...(namespace && { namespace }) });
      return collectPaths(items, { group: r.group === 'core' ? '' : r.group, kind });
    },
  });
  return data && data.length > 0 ? data : ALWAYS_THERE;
}
