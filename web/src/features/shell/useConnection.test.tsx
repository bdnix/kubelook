import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FakeWebSocket } from '../../test/FakeWebSocket';
import { fakeClient, jsonResponse, makeWrapper } from '../../test/render';
import { makeSocket } from '../../test/socket';
import { SocketContext } from '../../ws/context';
import { useConnection } from './useConnection';

function setup(me: () => Response) {
  const socket = makeSocket();
  const queryClient = new QueryClient();
  const signedOut = vi.spyOn(queryClient, 'invalidateQueries');
  const asked = vi.fn(me);
  const Outer = makeWrapper(fakeClient({ 'GET /me': asked }), '/', undefined, queryClient);
  const view = renderHook(() => useConnection(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Outer>
        <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>
      </Outer>
    ),
  });
  return { signedOut, asked, ...view };
}
const unauthenticated = () => jsonResponse({ error: { code: 'unauthenticated', message: 'x' } }, 401);

describe('useConnection', () => {
  it('connects at once, and asks who is signed in when the server ends the session', () => {
    const { signedOut } = setup(unauthenticated);
    expect(FakeWebSocket.instances).toHaveLength(1);
    act(() => FakeWebSocket.last.serverOpen());
    expect(signedOut).not.toHaveBeenCalled();
    act(() => FakeWebSocket.last.serverClose(4401));
    expect(signedOut).toHaveBeenCalledWith({ queryKey: ['me'] });
  });

  it('a refused connection of a session that ended shows the sign-in page', async () => {
    const { signedOut } = setup(unauthenticated);
    act(() => FakeWebSocket.last.serverClose(1006));
    await waitFor(() => expect(signedOut).toHaveBeenCalledWith({ queryKey: ['me'] }));
  });

  it('a server that is not there, or a proxy in the way, does not', async () => {
    const { signedOut, asked } = setup(() => jsonResponse({}, 502));
    act(() => FakeWebSocket.last.serverClose(1006));
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(signedOut).not.toHaveBeenCalled();
  });

  it('leaves the socket when the page goes', () => {
    const { signedOut, unmount } = setup(unauthenticated);
    unmount();
    FakeWebSocket.last.serverClose(4401);
    expect(signedOut).not.toHaveBeenCalled();
  });
});
