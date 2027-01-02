import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../api/context';
import { useChanges } from '../../state/useChanges';
import type { HelmRelease } from './api';

/**
 * The releases of a cluster, read when a view opens and each time one of them changes. `live` is false when the user may
 * not watch them.
 */
export function useReleases(cluster: string) {
  const api = useApi();
  const queries = useQueryClient();
  const live = useChanges(cluster, 'helm', () => {
    for (const what of ['releases', 'release'])
      void queries.invalidateQueries({ queryKey: ['helm', cluster, what] });
  });
  const query = useQuery({
    queryKey: ['helm', cluster, 'releases'],
    queryFn: async () =>
      (await api.get<{ releases: HelmRelease[] }>(`/clusters/${encodeURIComponent(cluster)}/helm/releases`))
        .releases,
    retry: false,
  });
  return { ...query, live };
}
