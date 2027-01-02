import { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { FakeWebSocket } from '../test/FakeWebSocket';
import { fakeClient, makeWrapper } from '../test/render';
import { makeSocket } from '../test/socket';
import { SocketContext } from '../ws/context';
import { useClusterApi } from './useClusterApi';

function setup(enabled = true) {
  const queries = new QueryClient();
  const Outer = makeWrapper(fakeClient({}), '/', undefined, queries);
  const socket = makeSocket();
  const keys = [
    ['discovery', 'c'],
    ['modules', 'c'],
    ['crd', 'c', 'example.com', 'widgets'],
    ['discovery', 'other'],
  ];
  for (const key of keys) queries.setQueryData(key, 'known');
  const hook = renderHook(() => useClusterApi('c', enabled), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Outer>
        <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>
      </Outer>
    ),
  });
  return { ...hook, old: () => keys.filter((k) => queries.getQueryState(k)?.isInvalidated) };
}

describe('useClusterApi', () => {
  it('reads what depends on the API again when it changes, of that cluster only', () => {
    const { old, unmount } = setup();
    act(() => FakeWebSocket.last.serverOpen());
    expect(FakeWebSocket.last.frames.at(-1)).toEqual({
      op: 'changes.open',
      ch: 1,
      d: { cluster: 'c', what: 'api' },
    });
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'opened' }));
    expect(old()).toEqual([]);
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'changed', d: {} }));
    expect(old().map((k) => k.slice(0, 2).join(' '))).toEqual(['discovery c', 'modules c', 'crd c']);
    unmount();
    expect(FakeWebSocket.last.frames.at(-1)).toEqual({ op: 'changes.close', ch: 1 });
  });

  it('asks for nothing until the cluster is open', () => {
    setup(false);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});
