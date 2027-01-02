import { keepPreviousData, useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useCallback } from 'react';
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

/** Numbers that were read a moment ago are good enough for the next view that shows them. */
const USAGE_FRESH_MS = 30_000;

const base = (cluster: string) => `/clusters/${encodeURIComponent(cluster)}/metrics`;

const podKey = (i: MetricItem) => `${i.namespace ?? ''}/${i.name}`;
const nodeKey = (i: MetricItem) => i.name;

export interface Usage {
  /** False until an answer came, and in a cluster that has no such numbers. */
  available: boolean;
  byKey: Map<string, MetricItem>;
}

/** Reads the numbers of metrics-server when a view opens. They are read again only when the user asks (`UsageRefresh`). */
function useUsage(
  cluster: string,
  reads: { key: string; path: string }[],
  enabled: boolean,
  keyOf: (i: MetricItem) => string,
): Usage {
  const api = useApi();
  const combine = useCallback(
    (answers: UseQueryResult<MetricsAnswer>[]): Usage => ({
      available: answers.some((a) => a.data?.available === true),
      byKey: new Map(answers.flatMap((a) => (a.data?.items ?? []).map((i) => [keyOf(i), i] as const))),
    }),
    [keyOf],
  );
  return useQueries({
    queries: reads.map((r) => ({
      queryKey: ['usage', cluster, r.key],
      queryFn: () => api.get<MetricsAnswer>(`${base(cluster)}/${r.path}`),
      enabled,
      staleTime: USAGE_FRESH_MS,
      retry: false,
    })),
    combine,
  });
}

/** The CPU and memory of the pods, by `namespace/name`. The empty string is all namespaces. */
export function usePodMetrics(cluster: string, namespaces: string | string[], enabled = true): Usage {
  const reads = [namespaces].flat().map((n) => ({
    key: `pods/${n}`,
    path: n ? `pods?namespace=${encodeURIComponent(n)}` : 'pods',
  }));
  return useUsage(cluster, reads, enabled, podKey);
}

const NODES = [{ key: 'nodes', path: 'nodes' }];

/** The CPU and memory of the nodes, by name. */
export function useNodeMetrics(cluster: string, enabled = true): Usage {
  return useUsage(cluster, NODES, enabled, nodeKey);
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

const SOON_MS = 500;

/** How far apart the points of a series are. A new one is there after as long. */
function stepOf(a: SeriesAnswer | undefined): number | undefined {
  const [first, second] = a?.times ?? [];
  return first !== undefined && second !== undefined ? (second - first) * 1000 : undefined;
}

/**
 * Usage over time from the cluster's Prometheus. Undefined until it answers, and when the user may not see it. While the
 * chart can be seen, in the visible tab, it is read again each time it has a new point.
 */
export function useSeries(cluster: string, query: SeriesQuery, onScreen = true): SeriesAnswer | undefined {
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
    staleTime: (query) => stepOf(query.state.data) ?? Infinity,
    refetchInterval: (query) => {
      const step = stepOf(query.state.data);
      if (!onScreen || step === undefined) return false;
      // What is overdue, because nobody saw the chart, is read at once; what failed waits like a new point.
      const { dataUpdatedAt, errorUpdatedAt } = query.state;
      return Math.max(SOON_MS, Math.max(dataUpdatedAt, errorUpdatedAt) + step - Date.now());
    },
    retry: false,
  }).data;
}
