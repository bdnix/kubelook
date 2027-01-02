import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MantineProvider } from '@mantine/core';
import { render as rtlRender, type RenderOptions, type RenderResult } from '@testing-library/react';
import type { JSXElementConstructor, ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { ApiContext } from '../api/context';
import { createClient, type ApiClient } from '../api/client';
import { VaultStoreContext } from '../features/credentials/context';
import type { VaultStore } from '../features/credentials/vaultStore';
import { theme } from '../theme/theme';
import { SocketContext } from '../ws/context';
import type { Socket } from '../ws/socket';

/**
 * Mantine with the app's theme. The test environment turns off transitions and renders portals inline, and no
 * <style> tags are added: jsdom applies no CSS, and they would sit in the container a test inspects.
 */
function Mantine({ children }: { children: ReactNode }) {
  return (
    <MantineProvider theme={theme} env="test" withCssVariables={false} withGlobalClasses={false}>
      {children}
    </MantineProvider>
  );
}

/** Testing Library's render inside Mantine, around any wrapper of the test. Tests use this, not the library's. */
export function render(ui: ReactElement, options: RenderOptions = {}): RenderResult {
  const Inner: JSXElementConstructor<{ children: ReactNode }> =
    options.wrapper ?? (({ children }) => children);
  return rtlRender(ui, {
    ...options,
    wrapper: ({ children }) => (
      <Mantine>
        <Inner>{children}</Inner>
      </Mantine>
    ),
  });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A client whose fetch answers from a table of "METHOD /path" → response factory. */
export function fakeClient(routes: Record<string, () => Response>): ApiClient {
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).replace('/api/v1', '')}`;
    const make = routes[key];
    return Promise.resolve(make ? make() : jsonResponse({ error: { code: 'not_found', message: key } }, 404));
  });
  return createClient({ fetch });
}

export function makeWrapper(
  client: ApiClient = fakeClient({}),
  route = '/',
  vaultStore?: VaultStore,
  queryClient: QueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <Mantine>
        <QueryClientProvider client={queryClient}>
          <ApiContext.Provider value={client}>
            <VaultStoreContext.Provider value={vaultStore ?? null}>
              <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
            </VaultStoreContext.Provider>
          </ApiContext.Provider>
        </QueryClientProvider>
      </Mantine>
    );
  };
}

export function renderApp(
  ui: ReactElement,
  {
    route = '/',
    client = fakeClient({}),
    vaultStore,
    queryClient,
    socket,
  }: {
    route?: string;
    client?: ApiClient;
    vaultStore?: VaultStore;
    queryClient?: QueryClient;
    /** A connection that the test plays the server of. */
    socket?: Socket;
  } = {},
): RenderResult {
  const connected = socket ? <SocketContext.Provider value={socket}>{ui}</SocketContext.Provider> : ui;
  return rtlRender(connected, { wrapper: makeWrapper(client, route, vaultStore, queryClient) });
}
