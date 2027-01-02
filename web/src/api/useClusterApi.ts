import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useChanges } from '../state/useChanges';

/**
 * Keeps what the page knows of the cluster's API up to date: a custom kind that is installed or removed changes the
 * sidebar, the modules and the columns. Without the right to watch the definitions it is read when the page is loaded.
 */
export function useClusterApi(cluster: string, enabled: boolean): void {
  const queries = useQueryClient();
  const readAgain = useCallback(() => {
    for (const key of ['discovery', 'modules', 'crd'])
      void queries.invalidateQueries({ queryKey: [key, cluster] });
  }, [queries, cluster]);
  useChanges(cluster, 'api', readAgain, enabled);
}
