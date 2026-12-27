import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useApi } from '../../api/context';
import type { SeriesAnswer } from './api';

export type Metric = 'cpu' | 'memory' | 'network';

/** Usage over time from the cluster's Prometheus, one line per namespace, node or pod. */
export function useSeries(
  cluster: string,
  metric: Metric,
  by: 'namespace' | 'node' | 'pod' | 'direction',
  { minutes = 60, namespace = '', names }: { minutes?: number; namespace?: string; names?: string[] } = {},
) {
  const api = useApi();
  const q = new URLSearchParams({ metric, by, minutes: String(minutes) });
  if (namespace) q.set('namespace', namespace);
  if (names) q.set('names', names.join(','));
  return useQuery({
    queryKey: ['metrics-series', cluster, q.toString()],
    queryFn: () =>
      api.get<SeriesAnswer>(`/clusters/${encodeURIComponent(cluster)}/metrics/series?${q.toString()}`),
    // Another range keeps the old lines until the new ones are there.
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    retry: false,
  }).data;
}
