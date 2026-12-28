import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '../../api/client';
import { clearToasts, Toasts } from '../../components/Toasts';
import { clusterRoleStore } from '../../state/clusterRole';
import { LiveContext } from '../../state/useLive';
import { makeLiveStore } from '../../test/live';
import { jsonResponse, renderApp } from '../../test/render';
import { ClusterPage } from './ClusterPage';
import { RoleMenu } from './Roles';
import type { ClusterEntry } from './useClusters';

const entry = (over: Partial<ClusterEntry> = {}): ClusterEntry => ({
  id: 'v:prod',
  name: 'prod',
  state: 'closed',
  roles: ['admin', 'viewer'],
  ...over,
});

/** An API with one cluster; `asked` lists every request but the one for the clusters. */
function api(cluster: ClusterEntry, open: () => Response = () => jsonResponse({ state: 'open' })) {
  const asked: { path: string; body?: unknown }[] = [];
  const client = createClient({
    fetch: vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace('/api/v1', '');
      if (path === '/clusters')
        return Promise.resolve(
          jsonResponse({ sources: [{ type: 'vault', label: 'Vault', status: 'ok', clusters: [cluster] }] }),
        );
      asked.push({ path, ...(typeof init?.body === 'string' && { body: JSON.parse(init.body) as unknown }) });
      return Promise.resolve(path.endsWith('/open') ? open() : jsonResponse({}, 404));
    }),
  });
  return { client, asked };
}

beforeEach(() => {
  clusterRoleStore.setState({ chosen: {} });
  clearToasts();
});

describe('opening a cluster', () => {
  const mount = (cluster: ClusterEntry) => {
    const { client, asked } = api(cluster);
    renderApp(
      <LiveContext.Provider value={makeLiveStore()}>
        <Routes>
          <Route path="/c/:cluster/*" element={<ClusterPage />} />
        </Routes>
      </LiveContext.Provider>,
      { client, route: '/c/v%3Aprod' },
    );
    return asked;
  };

  it('with several roles asks which one, and reads nothing before', async () => {
    const asked = mount(entry());
    expect(await screen.findByRole('heading', { name: 'Open prod as' })).toBeInTheDocument();
    expect(asked).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'viewer' }));
    await waitFor(() =>
      expect(asked[0]).toEqual({ path: '/clusters/v%3Aprod/open', body: { role: 'viewer' } }),
    );
    expect(screen.queryByRole('heading', { name: 'Open prod as' })).toBeNull();
  });

  it.each([
    ['only one role', { roles: ['admin'] }],
    ['a role the server remembers', { selectedRole: 'viewer' }],
  ])('with %s does not ask', async (_, over) => {
    const asked = mount(entry(over));
    await waitFor(() => expect(asked[0]?.path).toBe('/clusters/v%3Aprod/open'));
    expect(screen.queryByRole('heading', { name: 'Open prod as' })).toBeNull();
  });

  it('asks again when the cluster does not open with the role, and tries the same or another one', async () => {
    let fail = true;
    const cluster = entry({ selectedRole: 'admin' });
    const { client, asked } = api(cluster, () =>
      fail
        ? jsonResponse({ error: { code: 'unprocessable', message: 'Vault says no.' } }, 422)
        : jsonResponse({ state: 'open' }),
    );
    renderApp(
      <LiveContext.Provider value={makeLiveStore()}>
        <Routes>
          <Route path="/c/:cluster/*" element={<ClusterPage />} />
        </Routes>
      </LiveContext.Provider>,
      { client, route: '/c/v%3Aprod' },
    );
    const opened = () => asked.filter((a) => a.path.endsWith('/open')).map((a) => a.body);
    expect(await screen.findByText('Vault says no.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'viewer' }));
    await waitFor(() => expect(opened()).toEqual([{}, { role: 'viewer' }]));
    fail = false;
    await userEvent.click(await screen.findByRole('button', { name: 'viewer' }));
    await waitFor(() => expect(opened()).toEqual([{}, { role: 'viewer' }, { role: 'viewer' }]));
    await waitFor(() => expect(screen.queryByText('Vault says no.')).toBeNull());
  });
});

describe('RoleMenu', () => {
  const mount = (open?: () => Response) => {
    const cluster = entry({ state: 'open', selectedRole: 'viewer' });
    const { client, asked } = api(cluster, open);
    renderApp(
      <LiveContext.Provider value={makeLiveStore()}>
        <RoleMenu cluster={cluster} role="viewer" />
        <Toasts />
      </LiveContext.Provider>,
      { client },
    );
    return asked;
  };

  it('opens the cluster with another role', async () => {
    const asked = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Role: prod · viewer' }));
    expect(await screen.findByRole('menuitem', { name: 'viewer' })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(screen.getByRole('menuitem', { name: 'admin' }));
    await waitFor(() =>
      expect(asked).toEqual([{ path: '/clusters/v%3Aprod/open', body: { role: 'admin' } }]),
    );
    await waitFor(() => expect(clusterRoleStore.getState().chosen).toEqual({ 'v:prod': 'admin' }));
  });

  it('does nothing for the role in use', async () => {
    const asked = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Role: prod · viewer' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'viewer' }));
    expect(asked).toEqual([]);
  });

  it('says so when the cluster does not open with the other role', async () => {
    mount(() => jsonResponse({ error: { code: 'forbidden', message: 'Not this one.' } }, 403));
    await userEvent.click(screen.getByRole('button', { name: 'Role: prod · viewer' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'admin' }));
    expect(await screen.findByText('prod stays open as viewer')).toBeInTheDocument();
    expect(screen.getByText('Not this one.')).toBeInTheDocument();
    expect(clusterRoleStore.getState().chosen).toEqual({});
  });

  it('is only text with one role', () => {
    renderApp(<RoleMenu cluster={entry({ roles: ['admin'] })} role="admin" />);
    expect(screen.getByText('prod · admin')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
