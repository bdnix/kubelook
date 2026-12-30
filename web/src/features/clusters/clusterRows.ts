import type { ClusterEntry, Source } from './useClusters';

export interface ClusterRow {
  cluster: ClusterEntry;
  /** Its Vault cannot be reached, so it cannot be opened: the name of that Vault. */
  vaultDown?: string;
  favourite: boolean;
  /** Tells apart clusters that share a name; absent when the name says enough. */
  note?: string;
}

/**
 * Every cluster the user can open, as one list: favourites first, then by name. Where the access to a cluster comes
 * from is not part of the list.
 */
export function clusterRows(sources: Source[], favourites: string[]): ClusterRow[] {
  const all = sources.flatMap((s) => s.clusters.map((cluster) => ({ cluster, source: s })));
  const pinned = new Set(favourites);
  const seen = new Map<string, number>();
  const inVaults = new Map<string, number>();
  for (const { cluster, source } of all) {
    seen.set(cluster.name, (seen.get(cluster.name) ?? 0) + 1);
    if (source.type === 'vault') inVaults.set(cluster.name, (inVaults.get(cluster.name) ?? 0) + 1);
  }
  return all
    .map(({ cluster, source }): ClusterRow => {
      const row: ClusterRow = { cluster, favourite: pinned.has(cluster.id) };
      const vault = source.type === 'vault';
      if (vault && source.status === 'unreachable' && cluster.state === 'closed')
        row.vaultDown = source.label;
      if (vault && (inVaults.get(cluster.name) ?? 0) > 1) row.note = source.label;
      // The rest of the ID of a kubeconfig cluster, "file/context", is unique.
      if (!vault && (seen.get(cluster.name) ?? 0) > 1) row.note = cluster.id.replace(/^k:/, '');
      return row;
    })
    .sort(
      (a, b) =>
        Number(b.favourite) - Number(a.favourite) ||
        a.cluster.name.localeCompare(b.cluster.name, undefined, { numeric: true }) ||
        (a.note ?? '').localeCompare(b.note ?? ''),
    );
}

/** The name of a cluster for assistive technology, with what tells it apart. */
export const rowName = ({ cluster, note }: ClusterRow) => (note ? `${cluster.name} (${note})` : cluster.name);
