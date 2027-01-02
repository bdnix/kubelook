import { useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useRetryLive } from '../../state/useLive';
import { useClusters, type ClusterEntry } from './useClusters';

/** Whether the query reads the cluster: its key names it, alone or as the start of a path. */
const reads = (cluster: string) => (query: Query) =>
  query.queryKey.some((k) => k === cluster || (typeof k === 'string' && k.startsWith(`${cluster}/`)));

/**
 * Keeps the page in step with the kubeconfigs on this computer (`kubelook local`). Somebody who changes one does it
 * elsewhere, in an editor or a terminal: the clusters are listed again when they come back to the window. What came over
 * a connection that is no longer used is then read again.
 */
export function useKubeconfigChanges(local: boolean) {
  const queries = useQueryClient();
  const retry = useRetryLive();
  const clusters = useClusters().data;

  useEffect(() => {
    if (!local) return undefined;
    const look = () => void queries.invalidateQueries({ queryKey: ['clusters'] });
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [local, queries]);

  const seen = useRef(new Map<string, ClusterEntry>()); // every cluster there ever was, as it was last
  const listed = useRef(new Set<string>()); // those of the latest list
  useEffect(() => {
    if (!clusters) return;
    const now = clusters.flatMap((s) => s.clusters).filter((c) => c.revision !== undefined);
    const earlier = listed.current;
    listed.current = new Set(now.map((c) => c.id));
    for (const c of now) {
      const before = seen.current.get(c.id);
      seen.current.set(c.id, c);
      if (!before || (before.revision === c.revision && earlier.has(c.id))) continue;
      // The server lists the open watches again by itself. One that ended with an error has to be asked for.
      retry(c.id);
      if (before.revision === c.revision) continue;
      // Another server is another cluster: nothing read from the old one may stay on the screen.
      if (before.server !== c.server) void queries.resetQueries({ predicate: reads(c.id) });
      else void queries.invalidateQueries({ predicate: reads(c.id) });
    }
  }, [clusters, queries, retry]);
}
