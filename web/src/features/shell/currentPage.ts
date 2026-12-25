import { matchPath } from 'react-router';
import { getKind } from '../../kinds/registry';
import { clusterPath } from '../../lib/paths';
import { MODULE_ENTRIES } from '../modules/registry';

/** The pages of a cluster that are not lists of a kind, by the last part of their address. */
const PAGE_TITLES: Record<string, string> = {
  '': 'Overview',
  flux: 'FluxCD',
  'who-can': 'Who can…',
  helm: 'Helm releases',
  'resource-map': 'Resource Map',
  'pod-files': 'Pod Files',
};

export interface CurrentPage {
  /** The cluster in view; absent outside a cluster. */
  cluster?: string;
  /** The page's title; absent when the address is not a page. */
  title?: string;
  to?: string;
  /** The kind the page lists. */
  list?: { group: string; kind: string };
  /** The name of the object open in the drawer. */
  object?: string;
  /** Whether the page shows the resource map, which the namespace filter narrows. */
  map?: boolean;
}

const PAGES_OF_A_KIND = [
  '/c/:cluster/:group/:kind',
  '/c/:cluster/ns/:namespace/:group/:kind/:name',
  '/c/:cluster/:group/:kind/:name',
];

/** The text of a part of an address; a damaged one is taken as it is. */
export function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The parts of an address that fits the pattern, decoded (matchPath alone decodes only the slashes). */
function match<K extends string>(pattern: string, pathname: string): Partial<Record<K, string>> | undefined {
  const params = matchPath(pattern, pathname)?.params;
  if (!params) return undefined;
  const parts = Object.entries(params).flatMap(([k, v]) => (v === undefined ? [] : [[k, decode(v)]]));
  return Object.fromEntries(parts) as Partial<Record<K, string>>;
}

/** What an address shows: the cluster, the page and the object open over it. */
export function currentPage(pathname: string): CurrentPage {
  if (matchPath('/settings', pathname)) return { title: 'Settings', to: '/settings' };
  const cluster = match<'cluster'>('/c/:cluster/*', pathname)?.cluster;
  if (cluster === undefined) return {};
  const base = clusterPath(cluster);
  const page = match<'page'>('/c/:cluster/:page?', pathname);
  if (page) {
    const id = page.page ?? '';
    const title = Object.hasOwn(PAGE_TITLES, id) ? PAGE_TITLES[id] : undefined;
    if (title === undefined) return { cluster };
    return { cluster, title, to: id ? `${base}/${id}` : base, map: id === 'resource-map' };
  }
  const module = match<'name'>('/c/:cluster/modules/:name', pathname);
  if (module) {
    const entry = MODULE_ENTRIES.find((e) => e.name === module.name);
    return entry ? { cluster, title: entry.title, to: `${base}/modules/${entry.name}` } : { cluster };
  }
  const { group, kind, name } =
    PAGES_OF_A_KIND.map((p) => match<'group' | 'kind' | 'name'>(p, pathname)).find((m) => m) ?? {};
  if (!group || !kind) return { cluster };
  return {
    cluster,
    title: getKind(group, kind).title,
    to: `${base}/${encodeURIComponent(group)}/${encodeURIComponent(kind)}`,
    list: { group, kind },
    ...(name ? { object: name } : {}),
  };
}

/** The decoded address of the page in view, without the object open over it. */
export function listPath(pathname: string): string {
  return decode(currentPage(pathname).to ?? pathname);
}
