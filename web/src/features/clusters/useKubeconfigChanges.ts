import { useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useStatus } from '../../api/status';
import { useRetryLive } from '../../state/useLive';
import { useClusters, type ClusterEntry } from './useClusters';

/** Whether the query reads the cluster: its key names it, alone or as the start of a path. */
const reads = (cluster: string) => (query: Query) =>
  query.queryKey.some((k) => k === cluster || (typeof k === 'string' && k.startsWith(`${cluster}/`)));

/**
 * Keeps the page in step with the kubeconfigs on this computer (`kubelook local`). The server says in its status that
 * they changed; then the clusters are listed again, and what came over a connection that is no longer used is read again.
 */
export function useKubeconfigChanges() {
  const queries = useQueryClient();
  const retry = useRetryLive();
  const version = useStatus().data?.kubeconfigs;
  const clusters = useClusters().data;

  const seenVersion = useRef(version);
  useEffect(() => {
    const before = seenVersion.current;
    seenVersion.current = version;
    if (before !== undefined && version !== undefined && before !== version)
      void queries.invalidateQueries({ queryKey: ['clusters'] });
  }, [version, queries]);

  const seen = useRef(new Map<string, ClusterEntry>());
  useEffect(() => {
    for (const c of clusters?.flatMap((s) => s.clusters) ?? []) {
      if (c.revision === undefined) continue;
      const before = seen.current.get(c.id);
      seen.current.set(c.id, c);
      if (!before) continue;
      // The server lists the open watches again by itself. One that ended with an error has to be asked for.
      retry(c.id);
      if (before.revision === c.revision) continue;
      // Another server is another cluster: nothing read from the old one may stay on the screen.
      if (before.server !== c.server) void queries.resetQueries({ predicate: reads(c.id) });
      else void queries.invalidateQueries({ predicate: reads(c.id) });
    }
  }, [clusters, queries, retry]);
}
