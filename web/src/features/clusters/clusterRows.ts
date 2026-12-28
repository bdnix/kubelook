import type { ClusterEntry, Source } from './useClusters';

export interface ClusterRow {
  cluster: ClusterEntry;
  /** Opens with a Vault credential: it can have roles, and cannot be opened while Vault is down. */
  vault: boolean;
  favourite: boolean;
  /** Tells apart clusters that share a name; absent when the name says enough. */
  note?: string;
}

/**
 * Every cluster the user can open, as one list: favourites first, then by name. Where the access to a cluster comes
 * from is not part of the list.
 */
export function clusterRows(sources: Source[], favourites: string[]): ClusterRow[] {
  const all = sources.flatMap((s) => s.clusters.map((cluster) => ({ cluster, vault: s.type === 'vault' })));
  const pinned = new Set(favourites);
  const seen = new Map<string, number>();
  for (const { cluster } of all) seen.set(cluster.name, (seen.get(cluster.name) ?? 0) + 1);
  return all
    .map((row): ClusterRow => {
      const { id, name } = row.cluster;
      const favourite = pinned.has(id);
      // The rest of the ID of a kubeconfig cluster, "file/context", is unique.
      return !row.vault && (seen.get(name) ?? 0) > 1
        ? { ...row, favourite, note: id.replace(/^k:/, '') }
        : { ...row, favourite };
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
