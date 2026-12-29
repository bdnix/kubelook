import { useMatch } from 'react-router';
import { findResource, useDiscovery } from '../../api/discovery';
import { knownKinds } from '../../kinds/registry';
import { clusterPath } from '../../lib/paths';
import { visibleEntries } from '../modules/registry';
import { useModules } from '../modules/useModules';
import { pagesOf, useCanList } from '../shell/pages';

export interface PaletteItem {
  id: string;
  title: string;
  /** Where choosing it goes. */
  path: string;
}

/**
 * How well `query` matches `title`: -1 when its letters do not appear in order, otherwise a score that is higher
 * for matches that start early, run together and begin words.
 */
export function fuzzyScore(query: string, title: string): number {
  if (query === '') return 0;
  const q = query.toLowerCase();
  const t = title.toLowerCase();
  let at = 0;
  let score = 100 - t.length * 0.5;
  let previous = -2;
  for (const ch of q) {
    const i = t.indexOf(ch, at);
    if (i < 0) return -1;
    score += previous === i - 1 ? 8 : 0;
    score += i === 0 || t[i - 1] === ' ' ? 6 : 0;
    score -= (i - at) * 0.5;
    previous = i;
    at = i + 1;
  }
  return score;
}

/** What the palette offers: the pages, modules and kinds of the open cluster (never of another one), and the settings. */
export function usePaletteItems(): PaletteItem[] {
  const match = useMatch('/c/:cluster/*');
  const cluster = match?.params['cluster'];
  const discovery = useDiscovery(cluster ?? '', cluster !== undefined);
  const modules = useModules(cluster ?? '', cluster !== undefined);
  const canList = useCanList(cluster ?? '', discovery.data);
  const items: PaletteItem[] = [];
  if (cluster !== undefined) {
    const base = clusterPath(cluster);
    for (const k of knownKinds()) {
      if (discovery.data && !findResource(discovery.data, k.group, k.kind)) continue;
      items.push({
        id: `kind:${k.group}/${k.kind}`,
        title: k.title,
        path: `${base}/${k.group || 'core'}/${k.kind}`,
      });
    }
    for (const p of pagesOf(modules))
      items.push({
        id: `page:${p.path || 'overview'}`,
        title: p.fullTitle ?? p.title,
        path: p.path ? `${base}/${p.path}` : base,
      });
    for (const m of visibleEntries(modules ?? [], canList))
      items.push({ id: `module:${m.name}`, title: m.title, path: `${base}/modules/${m.name}` });
  }
  items.push({ id: 'view:settings', title: 'Settings', path: '/settings' });
  return items;
}
