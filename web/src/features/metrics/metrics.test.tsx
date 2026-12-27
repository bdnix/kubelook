import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '../../api/client';
import { ApiContext } from '../../api/context';
import { jsonResponse } from '../../test/render';
import { cpuText, memoryText, metricsColumns } from './columns';
import { MAX_SERIES_NAMES, METRICS_POLL_MS, useNodeMetrics, usePodMetrics, useSeries } from './useMetrics';

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

function setup(answer: () => unknown) {
  const urls: string[] = [];
  const fetch = vi.fn((url: string) => {
    urls.push(url);
    return Promise.resolve(jsonResponse(answer()));
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <ApiContext.Provider value={createClient({ fetch })}>{children}</ApiContext.Provider>
    </QueryClientProvider>
  );
  return { wrapper, urls, fetch };
}

describe('usePodMetrics and useNodeMetrics', () => {
  it('read the usage of the cluster, narrowed to a namespace', async () => {
    const { wrapper, urls } = setup(() => ({
      available: true,
      items: [{ namespace: 'ns', name: 'web', cpuMillicores: 250, memoryBytes: 1024 }],
    }));
    const { result } = renderHook(() => usePodMetrics('v:prod', 'ns'), { wrapper });
    await waitFor(() => expect(result.current.data?.available).toBe(true));
    expect(urls[0]).toBe('/api/v1/clusters/v%3Aprod/metrics/pods?namespace=ns');
    expect(result.current.byKey.get('ns/web')).toMatchObject({ cpuMillicores: 250 });

    const nodes = setup(() => ({
      available: true,
      items: [{ name: 'n1', cpuMillicores: 1, memoryBytes: 2 }],
    }));
    const n = renderHook(() => useNodeMetrics('v:prod'), { wrapper: nodes.wrapper });
    await waitFor(() => expect(n.result.current.data?.available).toBe(true));
    expect(nodes.urls[0]).toBe('/api/v1/clusters/v%3Aprod/metrics/nodes');
    expect(n.result.current.byKey.get('n1')).toMatchObject({ memoryBytes: 2 });
  });

  it('does nothing when it is switched off', () => {
    const { wrapper, fetch } = setup(() => ({ available: true, items: [] }));
    renderHook(() => usePodMetrics('v:prod', '', false), { wrapper });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('polls every 30 seconds while the page is visible, and not while it is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { wrapper, fetch } = setup(() => ({ available: true, items: [] }));
    renderHook(() => usePodMetrics('v:prod', ''), { wrapper });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(METRICS_POLL_MS).toBe(30_000);
    await vi.advanceTimersByTimeAsync(METRICS_POLL_MS + 100);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await vi.advanceTimersByTimeAsync(METRICS_POLL_MS * 4);
    expect(fetch).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await vi.advanceTimersByTimeAsync(METRICS_POLL_MS + 100);
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(2));
  });

  it('an unavailable answer is data, not an error', async () => {
    const { wrapper } = setup(() => ({ available: false, items: [] }));
    const { result } = renderHook(() => usePodMetrics('v:prod', ''), { wrapper });
    await waitFor(() => expect(result.current.data?.available).toBe(false));
    expect(result.current.byKey.size).toBe(0);
  });
});

describe('metrics columns', () => {
  it('format CPU and memory and sort as numbers', () => {
    expect(cpuText(250)).toBe('250m');
    expect(cpuText(2000)).toBe('2');
    expect(cpuText(1500)).toBe('1.5');
    expect(memoryText(134217728)).toBe('128Mi');
    const byKey = new Map([
      ['ns/web', { namespace: 'ns', name: 'web', cpuMillicores: 250, memoryBytes: 134217728 }],
    ]);
    const cols = metricsColumns(byKey, 'pod');
    expect(cols.map((c) => [c.id, c.title, c.sort])).toEqual([
      ['cpuUsage', 'CPU', 'number'],
      ['memoryUsage', 'Memory', 'number'],
    ]);
    const pod = { metadata: { namespace: 'ns', name: 'web' } };
    expect(cols[0]?.value(pod, 0)).toBe(250);
    expect(cols[1]?.value({ metadata: { namespace: 'ns', name: 'none' } }, 0)).toBe('');
  });

  it('node columns are named for what they are next to the allocatable columns', () => {
    const cols = metricsColumns(
      new Map([['n1', { name: 'n1', cpuMillicores: 1500, memoryBytes: 1 << 30 }]]),
      'node',
    );
    expect(cols.map((c) => c.title)).toEqual(['CPU used', 'Memory used']);
    expect(cols[0]?.value({ metadata: { name: 'n1' } }, 0)).toBe(1500);
  });
});

describe('useSeries', () => {
  it('asks for the lines, with as many names as fit', async () => {
    const { wrapper, urls } = setup(() => ({ available: true, times: [], series: [] }));
    const names = Array.from({ length: MAX_SERIES_NAMES + 5 }, (_, i) => `p${i}`);
    const { result } = renderHook(
      () => useSeries('v:prod', { metric: 'cpu', by: 'pod', namespace: 'ns', names, minutes: 360 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current?.available).toBe(true));
    const url = new URL(urls[0] ?? '', 'http://x');
    expect(url.pathname).toBe('/api/v1/clusters/v%3Aprod/metrics/series');
    expect(url.searchParams.get('names')?.split(',')).toHaveLength(MAX_SERIES_NAMES);
    expect(url.searchParams.get('namespace')).toBe('ns');
    expect(url.searchParams.get('minutes')).toBe('360');
  });
});
