import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useApi } from '../../api/context';

export interface MetricItem {
  namespace?: string;
  name: string;
  cpuMillicores: number;
  memoryBytes: number;
  containers?: Array<{ name: string; cpuMillicores: number; memoryBytes: number }>;
}

export interface MetricsAnswer {
  available: boolean;
  items: MetricItem[];
}

/** Usage over time: every line has one value per time, null where there was nothing to measure. */
export interface SeriesAnswer {
  available: boolean;
  times: number[];
  series: { name: string; values: (number | null)[] }[];
  /** The lines that are too many to draw, added up. */
  others?: { count: number; values: (number | null)[] };
  message?: string;
}

export const METRICS_POLL_MS = 30_000;

const base = (cluster: string) => `/clusters/${encodeURIComponent(cluster)}/metrics`;

/**
 * Polls metrics-server's numbers every 30 seconds. Polling stops while the page is hidden (React Query's
 * default) and starts again when it is shown.
 */
function useUsage(path: string, key: string, enabled: boolean, keyOf: (i: MetricItem) => string) {
  const api = useApi();
  const query = useQuery({
    queryKey: ['metrics', key],
    queryFn: () => api.get<MetricsAnswer>(path),
    enabled,
    refetchInterval: METRICS_POLL_MS,
    retry: false,
  });
  const byKey = useMemo(
    () => new Map((query.data?.items ?? []).map((i) => [keyOf(i), i])),
    [query.data, keyOf],
  );
  return { ...query, byKey };
}

const podKey = (i: MetricItem) => `${i.namespace ?? ''}/${i.name}`;
const nodeKey = (i: MetricItem) => i.name;

/** The CPU and memory of the pods, by `namespace/name`. */
export function usePodMetrics(cluster: string, namespace: string, enabled = true) {
  const query = namespace ? `?namespace=${encodeURIComponent(namespace)}` : '';
  return useUsage(`${base(cluster)}/pods${query}`, `${cluster}/pods/${namespace}`, enabled, podKey);
}

/** The CPU and memory of the nodes, by name. */
export function useNodeMetrics(cluster: string, enabled = true) {
  return useUsage(`${base(cluster)}/nodes`, `${cluster}/nodes`, enabled, nodeKey);
}

export type Metric = 'cpu' | 'memory' | 'network';

export interface SeriesQuery {
  metric: Metric;
  /** What each line stands for; network is always two lines, received and sent. */
  by: 'namespace' | 'node' | 'pod';
  namespace?: string | undefined;
  names?: string[] | undefined;
  minutes?: number | undefined;
}

/** More names do not fit the address of the request. */
export const MAX_SERIES_NAMES = 100;

/** Usage over time from the cluster's Prometheus. Undefined until it answers, and when the user may not see it. */
export function useSeries(cluster: string, query: SeriesQuery, enabled = true): SeriesAnswer | undefined {
  const api = useApi();
  const { metric, by, namespace, names, minutes = 60 } = query;
  const q = new URLSearchParams({ metric, by, minutes: String(minutes) });
  if (namespace) q.set('namespace', namespace);
  if (names) q.set('names', names.slice(0, MAX_SERIES_NAMES).join(','));
  return useQuery({
    queryKey: ['metrics', cluster, 'series', q.toString()],
    queryFn: () => api.get<SeriesAnswer>(`${base(cluster)}/series?${q.toString()}`),
    // Another range keeps the old lines until the new ones are there.
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: METRICS_POLL_MS,
    retry: false,
  }).data;
}
