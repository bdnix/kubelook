import { useShortcutHelp } from '../../state/shortcutHelp';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { layoutStore, LAYOUT_DEFAULTS } from '../../state/layout';
import { fakeClient, jsonResponse, renderApp } from '../../test/render';
import { TopBar } from './TopBar';

const served = (group: string, resource: string, kind: string, namespaced: boolean) => ({
  group,
  version: 'v1',
  resource,
  kind,
  namespaced,
  verbs: ['list'],
  preferred: true,
  servedVersions: ['v1'],
});
const cluster = (over: Record<string, unknown> = {}) => ({
  id: 'v:prod',
  name: 'prod',
  state: 'open',
  roles: ['viewer', 'admin'],
  selectedRole: 'admin',
  ...over,
});
const user = { name: 'Ada', email: 'ada@example.com' };

function mount(route: string, entry = cluster()) {
  return renderApp(<TopBar user={user} />, {
    route,
    client: fakeClient({
      'GET /clusters': () =>
        jsonResponse({ sources: [{ type: 'vault', label: 'Vault', status: 'ok', clusters: [entry] }] }),
      'GET /clusters/v%3Aprod/discovery': () =>
        jsonResponse({
          serverVersion: 'v1.35.0',
          resources: [served('', 'pods', 'Pod', true), served('', 'nodes', 'Node', false)],
        }),
    }),
  });
}
const crumbs = () =>
  within(screen.getByRole('navigation', { name: 'Breadcrumb' }))
    .getAllByRole('listitem')
    .map((c) => c.textContent);

describe('TopBar', () => {
  beforeEach(() => layoutStore.setState(LAYOUT_DEFAULTS));

  it.each([
    ['/', ['Clusters']],
    ['/settings', ['Clusters', 'Settings']],
    ['/c/v%3Aprod', ['Clusters', 'prod', 'Overview']],
    ['/c/v%3Aprod/core/Pod', ['Clusters', 'prod', 'Pods']],
    ['/c/v%3Aprod/ns/shop/core/Pod/web-1', ['Clusters', 'prod', 'Pods', 'web-1']],
    ['/c/v%3Aprod/core/Node/node-a', ['Clusters', 'prod', 'Nodes', 'node-a']],
    ['/c/v%3Aprod/helm', ['Clusters', 'prod', 'Helm releases']],
    ['/c/v%3Aprod/modules/keda', ['Clusters', 'prod', 'KEDA']],
    ['/c/v%3Aprod/nope', ['Clusters', 'prod']],
    ['/nope', ['Clusters']],
  ])('says where the user is on %s', async (route, want) => {
    mount(route);
    if (want.includes('prod')) await screen.findByText('prod');
    expect(crumbs()).toEqual(want);
  });

  it('links every step but the last, which is the current page', async () => {
    mount('/c/v%3Aprod/ns/shop/core/Pod/web-1');
    expect(await screen.findByRole('link', { name: 'prod' })).toHaveAttribute('href', '/c/v%3Aprod');
    expect(screen.getByRole('link', { name: 'Clusters' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Pods' })).toHaveAttribute('href', '/c/v%3Aprod/core/Pod');
    expect(screen.queryByRole('link', { name: 'web-1' })).toBeNull();
    expect(screen.getByText('web-1')).toHaveAttribute('aria-current', 'page');
  });

  it('shows the cluster and the role it was opened with', async () => {
    mount('/c/v%3Aprod/core/Pod');
    expect(await screen.findByText('prod · admin')).toBeInTheDocument();
  });

  it('shows the only role of a cluster, and none while it is closed', async () => {
    const one = mount('/c/v%3Aprod', cluster({ roles: ['viewer'], selectedRole: undefined }));
    expect(await screen.findByText('prod · viewer')).toBeInTheDocument();
    one.unmount();
    mount('/c/v%3Aprod', cluster({ state: 'closed' }));
    await screen.findByText('prod');
    expect(screen.queryByText(/ · /)).toBeNull();
  });

  it('offers the namespace filter where it has an effect', async () => {
    const pods = mount('/c/v%3Aprod/core/Pod');
    expect(await screen.findByRole('button', { name: 'Namespaces: all' })).toBeInTheDocument();
    pods.unmount();
    const map = mount('/c/v%3Aprod/resource-map');
    expect(await screen.findByRole('button', { name: 'Namespaces: all' })).toBeInTheDocument();
    map.unmount();
    mount('/c/v%3Aprod/core/Node');
    await screen.findByText('Nodes');
    await screen.findByText('prod · admin');
    expect(screen.queryByRole('button', { name: /^Namespaces/ })).toBeNull();
  });

  it('opens the command palette from its hint', async () => {
    mount('/');
    await userEvent.click(screen.getByRole('button', { name: 'Search and go to' }));
    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });

  it('the user menu names the account and holds Settings and Sign out', async () => {
    mount('/');
    await userEvent.click(screen.getByRole('button', { name: 'Account: Ada' }));
    const menu = within(await screen.findByRole('menu'));
    expect(menu.getByText('ada@example.com')).toBeInTheDocument();
    expect(menu.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(menu.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('hides and shows the resource sidebar, only where there is one', async () => {
    const home = mount('/');
    expect(screen.queryByRole('button', { name: /resource list/ })).toBeNull();
    home.unmount();
    mount('/c/v%3Aprod');
    await userEvent.click(screen.getByRole('button', { name: 'Hide the resource list' }));
    expect(layoutStore.getState().sidebarHidden).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Show the resource list' }));
    expect(layoutStore.getState().sidebarHidden).toBe(false);
  });

  it('opens the keyboard help from the user menu', async () => {
    mount('/');
    await userEvent.click(screen.getByRole('button', { name: 'Account: Ada' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Keyboard shortcuts' }));
    expect(useShortcutHelp.getState().open).toBe(true);
    act(() => useShortcutHelp.getState().show(false));
  });
});
