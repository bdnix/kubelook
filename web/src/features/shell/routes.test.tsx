import 'fake-indexeddb/auto';
import { screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { vaultStatusStore } from '../../state/vaultStatus';
import { fakeClient, jsonResponse, renderApp } from '../../test/render';
import { openVaultStore } from '../credentials/vaultStore';
import { KEY_CHANGED_NOTICE } from '../credentials/useRestore';
import { AppRoutes } from './routes';

function me(over: Record<string, unknown> = {}) {
  return {
    user: { id: 'u1', provider: 'google', email: 'a@example.com', name: 'Ann' },
    csrfToken: 'csrf-1',
    settings: { favouriteClusters: [], watchIdleSeconds: 30, theme: 'system' },
    maintenanceBanner: '',
    features: {
      kubeconfig: true,
      fileBrowser: true,
      nodeShell: false,
      helmVersion: 4,
      modules: {},
    },
    limits: {
      fileTransferBytes: 1,
      logsHistoryMaxLines: 2,
      logsLiveBufferLines: 3,
      vaultExpiryWarningSeconds: 1800,
    },
    vault: {
      id: 'main',
      address: 'https://vault.example.com',
      allowedAddresses: [],
      mountPrefix: 'kubernetes/',
      credsNamespace: 'itops',
    },
    keyId: 'k',
    ...over,
  };
}

afterEach(() => vi.useRealTimers());

const oneCluster = [
  {
    type: 'vault',
    label: 'Vault',
    status: 'ok',
    clusters: [{ id: 'v:prod', name: 'prod', roles: ['r'], state: 'closed' }],
  },
];

const twoClusters = [
  {
    ...oneCluster[0],
    clusters: [
      { id: 'v:prod', name: 'prod', roles: ['r'], state: 'closed' },
      { id: 'v:dev', name: 'dev', roles: ['r'], state: 'closed' },
    ],
  },
];

function signedIn(
  opts: { sources?: unknown[]; me?: Record<string, unknown>; extra?: Record<string, () => Response> } = {},
) {
  return fakeClient({
    'GET /me': () => jsonResponse(me(opts.me)),
    'GET /clusters': () => jsonResponse({ sources: opts.sources ?? oneCluster }),
    ...opts.extra,
  });
}
const signedOut = fakeClient({
  'GET /me': () => jsonResponse({ error: { code: 'unauthenticated', message: 'Sign in.' } }, 401),
  'GET /auth/providers': () => jsonResponse({ providers: ['google'] }),
});

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  vaultStatusStore.getState().clear();
});

describe('AppRoutes (signed in)', () => {
  it('Sign out ends the session on the server and shows the sign-in page', async () => {
    let out = false;
    const client = fakeClient({
      'GET /me': () =>
        out
          ? jsonResponse({ error: { code: 'unauthenticated', message: 'Sign in.' } }, 401)
          : jsonResponse(me()),
      'GET /clusters': () => jsonResponse({ sources: oneCluster }),
      'GET /auth/providers': () => jsonResponse({ providers: ['google'] }),
      'POST /auth/logout': () => {
        out = true;
        return new Response(null, { status: 204 });
      },
    });
    renderApp(<AppRoutes />, { client });
    await userEvent.click(await screen.findByRole('button', { name: 'Account: Ann' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeInTheDocument();
  });

  it('/ with clusters shows the cluster picker', async () => {
    renderApp(<AppRoutes />, { client: signedIn({ sources: twoClusters }) });
    expect(await screen.findByRole('heading', { name: 'Choose a cluster' })).toBeInTheDocument();
    expect(document.title).toBe('Kubelook');
  });

  it('/ with one cluster opens it, and the logo still leads to the cluster list', async () => {
    renderApp(<AppRoutes />, { client: signedIn() });
    await waitFor(() => expect(document.title).toMatch(/^Overview · .+ · Kubelook$/));
    await userEvent.click(await screen.findByRole('link', { name: 'Kubelook' }));
    expect(await screen.findByRole('heading', { name: 'Choose a cluster' })).toBeInTheDocument();
  });

  it('/ without any credentials is the landing page that asks for the type', async () => {
    renderApp(<AppRoutes />, { client: signedIn({ sources: [] }) });
    expect(await screen.findByRole('heading', { name: 'Add your credentials' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vault token' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kubeconfig' })).toBeInTheDocument();
  });

  it('the landing page asks for a Vault token at once when the server takes no kubeconfigs', async () => {
    const features = { kubeconfig: false, fileBrowser: true, nodeShell: false, helmVersion: 4, modules: {} };
    renderApp(<AppRoutes />, { client: signedIn({ sources: [], me: { features } }) });
    expect(await screen.findByLabelText('Vault token')).toBeInTheDocument();
    expect(screen.queryByText('Which type of credentials?')).toBeNull();
  });

  it('treats a failing cluster list like an empty one', async () => {
    const client = signedIn({
      extra: { 'GET /clusters': () => jsonResponse({ error: { code: 'internal', message: 'x' } }, 500) },
    });
    renderApp(<AppRoutes />, { client });
    expect(await screen.findByRole('heading', { name: 'Add your credentials' })).toBeInTheDocument();
  });

  it('shows the clusters in the rail, favourites first', async () => {
    const sources = [
      {
        type: 'vault',
        label: 'Vault',
        status: 'ok',
        clusters: [
          { id: 'v:a', name: 'a', state: 'closed' },
          { id: 'v:b', name: 'b', state: 'closed' },
        ],
      },
    ];
    const settings = { favouriteClusters: ['v:b'], watchIdleSeconds: 30, theme: 'system' };
    renderApp(<AppRoutes />, { client: signedIn({ sources, me: { settings } }) });
    const rail = await screen.findByRole('navigation', { name: 'Clusters' });
    await within(rail).findByRole('link', { name: 'b' });
    expect(
      within(rail)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['b', 'a']);
  });

  it('/settings shows the settings with adding and the saved credentials', async () => {
    renderApp(<AppRoutes />, { client: signedIn(), route: '/settings' });
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Add credentials' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Saved credentials' })).toBeInTheDocument();
  });

  it('/c/:cluster/* opens the cluster page for the decoded cluster ID', async () => {
    const sources = [
      {
        type: 'kubeconfig',
        label: 'prod',
        status: 'ok',
        clusters: [{ id: 'k:prod/ctx', name: 'ctx', state: 'closed' }],
      },
    ];
    renderApp(<AppRoutes />, { client: signedIn({ sources }), route: '/c/k%3Aprod%2Fctx/core/Pod' });
    expect(await screen.findByText('Opening the cluster…')).toBeInTheDocument();
  });

  it('a link to a cluster that is not in the session says so', async () => {
    renderApp(<AppRoutes />, { client: signedIn(), route: '/c/k%3Aother%2Fctx/core/Pod' });
    expect(await screen.findByText(/isn't available in your session/)).toBeInTheDocument();
  });

  it('opens the command palette on Ctrl+K', async () => {
    renderApp(<AppRoutes />, { client: signedIn({ sources: twoClusters }) });
    await screen.findByRole('heading', { name: 'Choose a cluster' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });

  it('a page that nobody touches asks the server for nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = signedIn({ sources: twoClusters });
    const get = vi.spyOn(client, 'get');
    const post = vi.spyOn(client, 'post');
    renderApp(<AppRoutes />, { client });
    await screen.findByRole('heading', { name: 'Choose a cluster' });
    await vi.advanceTimersByTimeAsync(1000);
    const loaded = [get.mock.calls.length, post.mock.calls.length];
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect([get.mock.calls.length, post.mock.calls.length]).toEqual(loaded);
  });

  it('a Vault that is down is asked again when the user says so, and never by itself', async () => {
    const sources = (status: string) => [
      {
        type: 'vault',
        vault: 'main',
        label: 'vault.example.com',
        status,
        clusters: [
          { id: 'v:prod', name: 'prod', state: 'closed' },
          { id: 'v:dev', name: 'dev', state: 'closed' },
        ],
      },
    ];
    let listed = 0;
    let refreshed = 0;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = signedIn({
      extra: {
        'GET /clusters': () => {
          listed++;
          return jsonResponse({ sources: sources('unreachable') });
        },
        'POST /clusters/refresh': () => {
          refreshed++;
          return jsonResponse({ sources: sources('ok') });
        },
      },
    });
    renderApp(<AppRoutes />, { client });
    expect(
      await screen.findByText(/open clusters keep working until their credentials expire/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Open prod\./ })).toBeDisabled();
    const before = listed;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect([listed, refreshed]).toEqual([before, 0]);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/open clusters keep working/)).toBeNull());
    expect(refreshed).toBe(1);
    const rail = screen.getByRole('navigation', { name: 'Clusters' });
    expect(within(rail).getByRole('link', { name: 'prod' })).toBeInTheDocument();
  });

  it('Refresh asks the Vaults for new clusters; without a Vault there is nothing to ask', async () => {
    const extra = {
      'POST /clusters/refresh': () =>
        jsonResponse({
          sources: [
            {
              ...twoClusters[0],
              clusters: [
                { id: 'v:prod', name: 'prod', state: 'closed' },
                { id: 'v:new', name: 'brand-new', state: 'closed' },
              ],
            },
          ],
        }),
    };
    const { unmount } = renderApp(<AppRoutes />, { client: signedIn({ sources: twoClusters, extra }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('link', { name: 'Open brand-new' })).toBeInTheDocument();
    unmount();

    const files = twoClusters.map((s) => ({ ...s, type: 'kubeconfig' }));
    renderApp(<AppRoutes />, { client: signedIn({ sources: files }) });
    await screen.findByRole('heading', { name: 'Choose a cluster' });
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it("on the user's own computer, says where kubeconfigs are read and offers no sign-out", async () => {
    const local = { local: { kubeconfigs: '/home/ada/.kube' } };
    renderApp(<AppRoutes />, { client: signedIn({ sources: [], me: local }) });
    expect(await screen.findByText(/found no kubeconfig in \/home\/ada\/\.kube/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Account: Ann' }));
    expect(await screen.findByRole('menuitem', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).toBeNull();
  });

  it("on the user's own computer, a new kubeconfig shows up when they come back to the window", async () => {
    let sources: unknown[] = [];
    const client = signedIn({
      me: { local: { kubeconfigs: '/home/ada/.kube' } },
      extra: { 'GET /clusters': () => jsonResponse({ sources }) },
    });
    renderApp(<AppRoutes />, { client });
    await screen.findByText(/found no kubeconfig/);
    sources = twoClusters;
    window.dispatchEvent(new Event('focus'));
    expect(await screen.findByRole('heading', { name: 'Choose a cluster' })).toBeInTheDocument();
  });

  it('unknown paths show "Page not found"', async () => {
    renderApp(<AppRoutes />, { client: signedIn(), route: '/nope/never' });
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('shows the maintenance banner', async () => {
    renderApp(<AppRoutes />, { client: signedIn({ me: { maintenanceBanner: 'Back at noon' } }) });
    expect(await screen.findByText('Back at noon')).toBeInTheDocument();
  });

  it('restores saved copies after sign-in and tells the user when the key changed', async () => {
    await openVaultStore('u1').put({
      id: 'vault_token',
      kind: 'vault_token',
      label: 'ada',
      sealed: 'S1',
      savedAt: '2026-11-14T12:00:00Z',
    });
    const client = signedIn({
      extra: {
        'POST /credentials/restore': () =>
          jsonResponse({ results: [{ status: 'key_changed', message: 'x' }] }),
      },
    });
    renderApp(<AppRoutes />, { client });
    expect(await screen.findByText(KEY_CHANGED_NOTICE)).toBeInTheDocument();
    expect(await openVaultStore('u1').list()).toEqual([]);
  });
});

describe('AppRoutes (signed out)', () => {
  it.each(['/', '/settings', '/c/v%3Aprod', '/nope'])('%s shows the sign-in page', async (route) => {
    renderApp(<AppRoutes />, { client: signedOut, route });
    expect(await screen.findByRole('heading', { level: 1, name: 'Kubelook' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Clusters' })).toBeNull();
  });
});

describe('AppRoutes (loading and failure)', () => {
  it('shows a loading status first', () => {
    renderApp(<AppRoutes />, { client: signedIn() });
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
  });

  it('shows an error banner when the server cannot be reached', async () => {
    const broken = fakeClient({
      'GET /me': () => jsonResponse({ error: { code: 'internal', message: 'x' } }, 500),
    });
    renderApp(<AppRoutes />, { client: broken });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server');
  });
});
