import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fakeClient, jsonResponse, makeWrapper } from '../../test/render';
import { LiveContext } from '../../state/useLive';
import type { LiveStore } from '../../state/live';
import type { ClusterEntry } from './useClusters';
import { useKubeconfigChanges } from './useKubeconfigChanges';

const DEV = 'k:config/dev';

async function setup(first: Partial<ClusterEntry>, local = true) {
  let entry: Partial<ClusterEntry> | undefined = first;
  const retry = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Outer = makeWrapper(
    fakeClient({
      'GET /clusters': () =>
        jsonResponse({
          sources: [
            {
              type: 'kubeconfig',
              label: 'config',
              status: 'ok',
              clusters: entry ? [{ id: DEV, name: 'dev', state: 'open', ...entry }] : [],
            },
          ],
        }),
    }),
    '/',
    undefined,
    queryClient,
  );
  const live = { getState: () => ({ retry }) } as unknown as LiveStore;
  renderHook(() => useKubeconfigChanges(local), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Outer>
        <LiveContext.Provider value={live}>{children}</LiveContext.Provider>
      </Outer>
    ),
  });
  await waitFor(() => expect(queryClient.getQueryData(['clusters'])).toBeDefined());
  for (const key of [
    ['discovery', DEV],
    ['metrics', `${DEV}/nodes`],
    ['discovery', `${DEV}2`],
  ])
    queryClient.setQueryData(key, 'old');
  return {
    queryClient,
    retry,
    change: async (next: Partial<ClusterEntry> | undefined) => {
      entry = next;
      await act(async () => void window.dispatchEvent(new Event('focus')));
    },
  };
}

describe('useKubeconfigChanges', () => {
  it('reads a cluster again when its credentials changed, and no other one', async () => {
    const { queryClient, retry, change } = await setup({ server: 'https://a', revision: 1 });
    expect(retry).not.toHaveBeenCalled();
    await change({ server: 'https://a', revision: 2 });
    await waitFor(() => expect(queryClient.getQueryState(['discovery', DEV])?.isInvalidated).toBe(true));
    expect(queryClient.getQueryState(['metrics', `${DEV}/nodes`])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(['discovery', DEV])).toBe('old');
    expect(queryClient.getQueryState(['discovery', `${DEV}2`])?.isInvalidated).toBe(false);
    expect(retry).toHaveBeenCalledWith(DEV);
  });

  it('forgets what it read when the context points at another server', async () => {
    const { queryClient, change } = await setup({ server: 'https://a', revision: 1 });
    await change({ server: 'https://b', revision: 2 });
    await waitFor(() => expect(queryClient.getQueryData(['discovery', DEV])).toBeUndefined());
    expect(queryClient.getQueryData(['discovery', `${DEV}2`])).toBe('old');
  });

  it('opens the lists again of a cluster that was gone for a while', async () => {
    const { queryClient, retry, change } = await setup({ server: 'https://a', revision: 1 });
    await change(undefined);
    await waitFor(() => expect(JSON.stringify(queryClient.getQueryData(['clusters']))).not.toContain(DEV));
    expect(retry).not.toHaveBeenCalled();
    await change({ server: 'https://a', revision: 1 });
    await waitFor(() => expect(retry).toHaveBeenCalledWith(DEV));
  });

  it('asks for nothing when nothing changed', async () => {
    const { queryClient, retry, change } = await setup({ server: 'https://a', revision: 1 });
    await change({ server: 'https://a', revision: 1 });
    expect(queryClient.getQueryState(['discovery', DEV])?.isInvalidated).toBe(false);
    expect(retry).not.toHaveBeenCalled();
  });

  it('does not look on a server, where nobody has kubeconfigs on the disk', async () => {
    const { queryClient, change } = await setup({ server: 'https://a' }, false);
    await change({ server: 'https://b' });
    expect(JSON.stringify(queryClient.getQueryData(['clusters']))).toContain('https://a');
  });

  it('leaves clusters alone that do not come from this computer', async () => {
    const { queryClient, retry, change } = await setup({ server: 'https://a' });
    await change({ server: 'https://b' });
    await waitFor(() =>
      expect(JSON.stringify(queryClient.getQueryData(['clusters']))).toContain('https://b'),
    );
    expect(queryClient.getQueryData(['discovery', DEV])).toBe('old');
    expect(retry).not.toHaveBeenCalled();
  });
});
