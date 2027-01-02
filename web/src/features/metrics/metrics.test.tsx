import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '../../api/client';
import { ApiContext } from '../../api/context';
import { jsonResponse, render } from '../../test/render';
import { UsageRefresh } from './UsageRefresh';
import { cpuText, memoryText, metricsColumns } from './columns';
import { MAX_SERIES_NAMES, useNodeMetrics, usePodMetrics, useSeries } from './useMetrics';

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

function wrapperOf(fetch: (url: string) => Promise<Response>) {
  const queries = new QueryClient();
  const client = createClient({ fetch });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={client}>{children}</ApiContext.Provider>
    </QueryClientProvider>
  );
}

function setup(answer: () => unknown) {
  const urls: string[] = [];
  const fetch = vi.fn((url: string) => {
    urls.push(url);
    return Promise.resolve(jsonResponse(answer()));
  });
  return { wrapper: wrapperOf(fetch), urls, fetch };
}

describe('usePodMetrics and useNodeMetrics', () => {
  it('read the usage of the cluster, narrowed to a namespace', async () => {
    const { wrapper, urls } = setup(() => ({
      available: true,
      items: [{ namespace: 'ns', name: 'web', cpuMillicores: 250, memoryBytes: 1024 }],
    }));
    const { result } = renderHook(() => usePodMetrics('v:prod', 'ns'), { wrapper });
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(urls[0]).toBe('/api/v1/clusters/v%3Aprod/metrics/pods?namespace=ns');
    expect(result.current.byKey.get('ns/web')).toMatchObject({ cpuMillicores: 250 });

    const nodes = setup(() => ({
      available: true,
      items: [{ name: 'n1', cpuMillicores: 1, memoryBytes: 2 }],
    }));
    const n = renderHook(() => useNodeMetrics('v:prod'), { wrapper: nodes.wrapper });
    await waitFor(() => expect(n.result.current.available).toBe(true));
    expect(nodes.urls[0]).toBe('/api/v1/clusters/v%3Aprod/metrics/nodes');
    expect(n.result.current.byKey.get('n1')).toMatchObject({ memoryBytes: 2 });
  });

  it('does nothing when it is switched off', () => {
    const { wrapper, fetch } = setup(() => ({ available: true, items: [] }));
    renderHook(() => usePodMetrics('v:prod', '', false), { wrapper });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads each of the chosen namespaces, and nothing else', async () => {
    const urls: string[] = [];
    const fetch = vi.fn((url: string) => {
      urls.push(url);
      const namespace = new URL(url, 'http://x').searchParams.get('namespace') ?? '';
      const items = [{ namespace, name: 'web', cpuMillicores: 1, memoryBytes: 2 }];
      return Promise.resolve(jsonResponse({ available: true, items }));
    });
    const wrapper = wrapperOf(fetch);
    const { result } = renderHook(() => usePodMetrics('c', ['a', 'b']), { wrapper });
    await waitFor(() => expect([...result.current.byKey.keys()]).toEqual(['a/web', 'b/web']));
    expect(urls).toEqual([
      '/api/v1/clusters/c/metrics/pods?namespace=a',
      '/api/v1/clusters/c/metrics/pods?namespace=b',
    ]);
  });

  it('are read once, and again only when somebody asks', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { wrapper, fetch } = setup(() => ({ available: true, items: [] }));
    const Page = () => {
      usePodMetrics('v:prod', '');
      return <UsageRefresh cluster="v:prod" />;
    };
    render(wrapper({ children: <Page /> }));
    const button = await screen.findByRole('button', { name: 'Read CPU and memory again' });
    expect(screen.getByText(/^CPU and memory of \d\d:\d\d:\d\d$/)).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });

  it('a cluster without such numbers has no button for them', async () => {
    const { wrapper, fetch } = setup(() => ({ available: false, items: [] }));
    const Page = () => <UsageRefresh cluster={usePodMetrics('v:prod', '').available ? 'x' : 'v:prod'} />;
    render(wrapper({ children: <Page /> }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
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

  describe('refreshes', () => {
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
    const STEP = 30;
    const answer = () => ({
      available: true,
      times: [1000, 1000 + STEP],
      series: [{ name: 'a', values: [1, 2] }],
    });
    const mount = (given = answer as () => unknown) => {
      const { wrapper, fetch } = setup(given);
      const hook = renderHook(({ on }) => useSeries('c', { metric: 'cpu', by: 'node' }, on), {
        wrapper,
        initialProps: { on: true },
      });
      return { ...hook, fetch };
    };
    const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

    it('when there is a new point, and not before', async () => {
      const { fetch } = mount();
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      await pass(STEP - 2);
      expect(fetch).toHaveBeenCalledTimes(1);
      await pass(4);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('not while the chart cannot be seen, and at once when it can again', async () => {
      const { fetch, rerender } = mount();
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      rerender({ on: false });
      await pass(600);
      expect(fetch).toHaveBeenCalledTimes(1);
      rerender({ on: true });
      await pass(2);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('not in a hidden tab', async () => {
      const { fetch } = mount();
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      await pass(600);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('never without a Prometheus', async () => {
      const { fetch } = mount(() => ({ available: false, times: [], series: [] }));
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      await pass(3600);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });
});
