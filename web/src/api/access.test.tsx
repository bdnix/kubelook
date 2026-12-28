import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useAccess, type AccessCheck } from './access';
import type { ApiClient } from './client';
import { ApiContext } from './context';

const check = (i: number): AccessCheck => ({ verb: 'list', group: 'example.io', resource: `kind${i}` });

function ask(checks: AccessCheck[]) {
  // Allows the even kinds, and refuses what the server refuses: more than 100 checks in one request.
  const post = vi.fn((_path: string, body: { checks: AccessCheck[] }) =>
    body.checks.length > 100
      ? Promise.reject(new Error('at most 100 checks per request'))
      : Promise.resolve({
          results: body.checks.map((c) => ({ allowed: Number(c.resource.slice(4)) % 2 === 0 })),
        }),
  );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiContext.Provider value={{ post } as unknown as ApiClient}>{children}</ApiContext.Provider>
    </QueryClientProvider>
  );
  return { post, ...renderHook(() => useAccess('v:prod', checks), { wrapper }) };
}

describe('useAccess', () => {
  it('asks once for up to 100 checks', async () => {
    const { post, result } = ask(Array.from({ length: 100 }, (_, i) => check(i)));
    await waitFor(() => expect(result.current.data).toHaveLength(100));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('asks in several requests for more, and keeps the results in the order of the checks', async () => {
    const checks = Array.from({ length: 250 }, (_, i) => check(i));
    const { post, result } = ask(checks);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(post.mock.calls.map(([, body]) => body.checks.length)).toEqual([100, 100, 50]);
    expect(result.current.data?.map((r) => r.allowed)).toEqual(checks.map((_, i) => i % 2 === 0));
  });
});
