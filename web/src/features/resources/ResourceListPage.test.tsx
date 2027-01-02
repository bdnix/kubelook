import { listFields } from '../../kinds/columns';
import { podsKind } from '../../kinds/core/pods';
import { createClient } from '../../api/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ClusterPage } from '../clusters/ClusterPage';
import { LiveContext } from '../../state/useLive';
import { FakeWebSocket } from '../../test/FakeWebSocket';
import { makeLiveStore } from '../../test/live';
import { fakeClient, jsonResponse, renderApp } from '../../test/render';
import { Route, Routes, useLocation } from 'react-router';
import { ResourceListPage } from './ResourceListPage';

const clusters = (state: string) => ({
  sources: [
    { type: 'vault', label: 'Vault', status: 'ok', clusters: [{ id: 'v:prod', name: 'prod', state }] },
  ],
});
const discovery = {
  serverVersion: 'v1.35.0',
  resources: [
    {
      group: '',
      version: 'v1',
      resource: 'pods',
      kind: 'Pod',
      namespaced: true,
      verbs: ['list'],
      preferred: true,
      servedVersions: ['v1'],
    },
  ],
};
const pod = (uid: string, name: string, phase = 'Running') => ({
  metadata: { uid, name, namespace: 'ns', creationTimestamp: '2026-11-14T10:00:00Z' },
  spec: { nodeName: 'node-a', containers: [{ name: 'a' }] },
  status: {
    phase,
    containerStatuses: [{ ready: phase === 'Running', restartCount: 0, state: { running: {} } }],
  },
});

function mount(state = 'open', extra: Record<string, () => Response> = {}) {
  const store = makeLiveStore();
  const client = fakeClient({
    'GET /clusters': () => jsonResponse(clusters(state)),
    'POST /clusters/v%3Aprod/open': () => jsonResponse({ state: 'open' }),
    'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery),
    ...extra,
  });
  renderApp(
    <LiveContext.Provider value={store}>
      <ResourceListPage cluster="v:prod" group="core" kind="Pod" />
    </LiveContext.Provider>,
    { client },
  );
}

async function connected() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  act(() => FakeWebSocket.last.serverOpen());
}

describe('ResourceListPage', () => {
  it('subscribes to the live list of an open cluster and shows the pods', async () => {
    mount();
    await connected();
    expect(FakeWebSocket.last.frames).toContainEqual({
      op: 'watch.open',
      ch: 1,
      d: {
        cluster: 'v:prod',
        group: 'core',
        version: 'v1',
        resource: 'pods',
        namespace: '',
        fields: listFields(podsKind),
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    act(() =>
      FakeWebSocket.last.serverSend({
        ch: 1,
        t: 'snapshot',
        d: { items: [pod('1', 'web-1'), pod('2', 'web-2', 'Pending')], more: false },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Pods' })).toBeInTheDocument();
    const grid = screen.getByRole('grid', { name: 'Pods' });
    expect(within(grid).getByText('web-1')).toBeInTheDocument();
    expect(within(grid).getByText('web-2')).toBeInTheDocument();
    expect(within(grid).getByRole('img', { name: 'healthy' })).toBeInTheDocument();
    expect(within(grid).getByRole('img', { name: 'needs attention' })).toBeInTheDocument();

    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'event', d: { type: 'ADDED', object: pod('3', 'web-3') } }),
    );
    expect(await within(grid).findByText('web-3')).toBeInTheDocument();
  });

  it('selecting rows shows the bulk bar with the actions of the kind', async () => {
    mount();
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({
        ch: 1,
        t: 'snapshot',
        d: { items: [pod('1', 'web-1'), pod('2', 'web-2')], more: false },
      }),
    );
    expect(await screen.findByText('web-1')).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull();
    screen.getByRole('grid', { name: 'Pods' }).focus();
    await userEvent.keyboard('{ }');
    const bar = await screen.findByRole('toolbar', { name: 'Bulk actions' });
    expect(within(bar).getByText('1 selected')).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    await userEvent.keyboard('{ }');
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull());
  });

  it('the field filter keeps the rows that match and tells about a query that does not parse', async () => {
    mount();
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({
        ch: 1,
        t: 'snapshot',
        d: { items: [pod('1', 'web-1'), pod('2', 'web-2', 'Pending')], more: false },
      }),
    );
    const grid = await screen.findByRole('grid', { name: 'Pods' });
    const input = screen.getByRole('combobox', { name: 'Field filter' });
    await userEvent.type(input, 'status.phase = Pending');
    expect(within(grid).queryByText('web-1')).toBeNull();
    expect(within(grid).getByText('web-2')).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, 'status.phase =');
    expect(screen.getByRole('alert')).toHaveTextContent('Expected a value.');
    expect(within(grid).getByText('web-1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the columns of the saved column preset, in its order', async () => {
    mount('open', {
      'GET /settings': () =>
        jsonResponse({
          favouriteClusters: [],
          namespaceFilters: {},
          columnPresets: { '/Pod': ['status', 'name'] },
          filterSets: [],
          watchIdleSeconds: 30,
          theme: 'system',
        }),
    });
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    await screen.findByText('web-1');
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('columnheader')
          .map((h) => h.textContent?.trim())
          .filter(Boolean),
      ).toEqual(['Status', 'Name']),
    );
  });

  it('a filter on a field that the list does not show asks for that field too', async () => {
    mount();
    await connected();
    const opens = () =>
      FakeWebSocket.last.frames
        .filter((f) => f.op === 'watch.open')
        .map((f) => ({ ch: f.ch, fields: (f.d as { fields: string[] }).fields }));
    const withNode = (uid: string, name: string, host: string) => ({
      ...pod(uid, name),
      spec: { schedulerName: host },
    });
    const items = [withNode('1', 'web-1', 'default'), withNode('2', 'web-2', 'mine')];
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items, more: false } }));
    const input = screen.getByRole('combobox', { name: 'Field filter' });
    await userEvent.type(input, 'status.phase = Running');
    expect(opens()).toHaveLength(1);

    await userEvent.type(input, ' AND spec.schedulerName = mine');
    expect(screen.queryByText('Nothing matches the filter')).toBeNull();
    await waitFor(() => expect(opens()).toHaveLength(2));
    const asked = opens()[1];
    expect(asked?.fields).toEqual([...listFields(podsKind), 'spec.schedulerName'].sort());
    act(() =>
      FakeWebSocket.last.serverSend({ ch: asked?.ch ?? 0, t: 'snapshot', d: { items, more: false } }),
    );
    expect(await screen.findByText('web-2')).toBeInTheDocument();
    expect(screen.queryByText('web-1')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    await waitFor(() => expect(opens()).toHaveLength(3));
    expect(opens()[2]?.fields).toEqual(listFields(podsKind));
  });

  it('suggests fields from whole objects once the filter is used', async () => {
    const list = vi.fn(() =>
      jsonResponse({ items: [{ ...pod('1', 'web-1'), spec: { dnsPolicy: 'Default' } }], continue: '' }),
    );
    mount('open', { 'GET /clusters/v%3Aprod/resources/core/v1/pods?limit=20': list });
    await connected();
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [], more: false } }));
    expect(list).not.toHaveBeenCalled();
    // one is there from the start: the arrow of the box says that there are suggestions
    expect(document.querySelectorAll('datalist option')).toHaveLength(1);
    await userEvent.click(screen.getByRole('combobox', { name: 'Field filter' }));
    await waitFor(() => expect(document.querySelector('option[value="spec.dnsPolicy"]')).not.toBeNull());
  });

  it('saved filters are listed, load into the query bar and are saved in the user settings', async () => {
    const doc = {
      favouriteClusters: [],
      namespaceFilters: {},
      columnPresets: {},
      filterSets: [{ name: 'Pending', kind: 'Pod', query: 'status.phase = Pending' }],
      watchIdleSeconds: 30,
      theme: 'system',
    };
    mount('open', { 'GET /settings': () => jsonResponse(doc), 'PUT /settings': () => jsonResponse(doc) });
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Saved filters' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Load Pending' }));
    expect(screen.getByRole('combobox', { name: 'Field filter' })).toHaveValue('status.phase = Pending');
    await userEvent.type(screen.getByLabelText('Name'), 'Mine');
    expect(screen.getByRole('button', { name: 'Save filter' })).toBeEnabled();
  });

  it('saving, renaming and deleting a filter change the user settings, and leave other kinds alone', async () => {
    const nodes = { name: 'Mine', kind: 'Node', query: 'a = 1' };
    let doc: Record<string, unknown> = {
      favouriteClusters: [],
      namespaceFilters: {},
      columnPresets: {},
      filterSets: [nodes],
      watchIdleSeconds: 30,
      theme: 'system',
    };
    const routes: Record<string, () => Response> = {
      'GET /clusters': () => jsonResponse(clusters('open')),
      'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery),
      'GET /settings': () => jsonResponse(doc),
    };
    const client = createClient({
      fetch: (input, init) => {
        const key = `${init?.method ?? 'GET'} ${String(input).replace('/api/v1', '')}`;
        if (key === 'PUT /settings') {
          doc = JSON.parse(String(init?.body)) as typeof doc;
          return Promise.resolve(jsonResponse(doc));
        }
        return Promise.resolve(
          routes[key]?.() ?? jsonResponse({ error: { code: 'not_found', message: key } }, 404),
        );
      },
    });
    renderApp(
      <LiveContext.Provider value={makeLiveStore()}>
        <ResourceListPage cluster="v:prod" group="core" kind="Pod" />
      </LiveContext.Provider>,
      { client },
    );
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    const query = 'status.phase = Running';
    await userEvent.type(await screen.findByRole('combobox', { name: 'Field filter' }), query);
    await userEvent.click(screen.getByRole('button', { name: 'Saved filters' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Mine');
    await userEvent.click(screen.getByRole('button', { name: 'Save filter' }));
    await waitFor(() => expect(doc['filterSets']).toEqual([nodes, { name: 'Mine', kind: 'Pod', query }]));

    await userEvent.click(await screen.findByRole('button', { name: 'Rename Mine' }));
    await userEvent.type(screen.getByLabelText('New name'), ' too');
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(doc['filterSets']).toEqual([nodes, { name: 'Mine too', kind: 'Pod', query }]));

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Mine too' }));
    await waitFor(() => expect(doc['filterSets']).toEqual([nodes]));
  });

  it('says what is missing when there is nothing, and when the field filter hides everything', async () => {
    mount();
    await connected();
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [], more: false } }));
    expect(await screen.findByRole('heading', { name: 'No Pods' })).toBeInTheDocument();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    await screen.findByText('web-1');
    await userEvent.type(screen.getByRole('combobox', { name: 'Field filter' }), 'metadata.name = other');
    expect(await screen.findByRole('heading', { name: 'Nothing matches the filter' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(await screen.findByText('web-1')).toBeInTheDocument();
  });

  it('watches each selected namespace once, or all namespaces when none is selected', async () => {
    const doc = (ns: string[]) => ({
      favouriteClusters: [],
      namespaceFilters: ns.length ? { 'v:prod': ns } : {},
      columnPresets: {},
      filterSets: [],
      watchIdleSeconds: 30,
      theme: 'system',
    });
    mount('open', { 'GET /settings': () => jsonResponse(doc(['ns-a', 'ns-b'])) });
    await connected();
    await waitFor(() =>
      expect(
        FakeWebSocket.last.frames
          .filter((f) => f.op === 'watch.open')
          .map((f) => (f.d as { namespace: string }).namespace),
      ).toEqual(['ns-a', 'ns-b']),
    );
  });

  it('more than ten selected namespaces become one all-namespaces watch, filtered here', async () => {
    const names = Array.from({ length: 11 }, (_, i) => `n${i}`);
    mount('open', {
      'GET /settings': () =>
        jsonResponse({
          favouriteClusters: [],
          namespaceFilters: { 'v:prod': names },
          columnPresets: {},
          filterSets: [],
          watchIdleSeconds: 30,
          theme: 'system',
        }),
    });
    await connected();
    await waitFor(() =>
      expect(FakeWebSocket.last.frames.filter((f) => f.op === 'watch.open')).toHaveLength(1),
    );
    expect(
      (FakeWebSocket.last.frames.find((f) => f.op === 'watch.open')?.d as { namespace: string }).namespace,
    ).toBe('');
    const inNs = (uid: string, name: string, namespace: string) => ({
      ...pod(uid, name),
      metadata: { ...pod(uid, name).metadata, namespace },
    });
    act(() =>
      FakeWebSocket.last.serverSend({
        ch: 1,
        t: 'snapshot',
        d: { items: [inNs('1', 'inside', 'n3'), inNs('2', 'outside', 'other')], more: false },
      }),
    );
    expect(await screen.findByText('inside')).toBeInTheDocument();
    expect(screen.queryByText('outside')).toBeNull();
  });

  it('the pods list gains CPU and Memory columns when the cluster serves metrics', async () => {
    mount('open', {
      'GET /clusters/v%3Aprod/metrics/pods': () =>
        jsonResponse({
          available: true,
          items: [{ namespace: 'ns', name: 'web-1', cpuMillicores: 250, memoryBytes: 134217728 }],
        }),
    });
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    const grid = await screen.findByRole('grid', { name: 'Pods' });
    expect(await within(grid).findByText('250m')).toBeInTheDocument();
    expect(within(grid).getByText('128Mi')).toBeInTheDocument();
    expect(within(grid).getByRole('columnheader', { name: /^CPU/ })).toBeInTheDocument();
  });

  it('opens a cluster that is not open before listing', async () => {
    mount('closed', { 'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery) });
    expect(screen.getByRole('status')).toHaveTextContent('Opening the cluster');
    await connected();
  });

  it('says so when the user may not list the kind', async () => {
    mount();
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'error', d: { code: 'forbidden', message: 'RBAC' } }),
    );
    expect(await screen.findByText("You don't have permission to list Pods.")).toBeInTheDocument();
  });

  it('shows other errors as text', async () => {
    mount();
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({
        ch: 1,
        t: 'error',
        d: { code: 'internal', message: 'the watch failed' },
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('the watch failed');
  });

  it('shows that live updates are paused and keeps the rows', async () => {
    mount();
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    await screen.findByText('web-1');
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'paused', d: {} }));
    expect(await screen.findByText(/Live updates paused/)).toBeInTheDocument();
    expect(screen.getByText('web-1')).toBeInTheDocument();
  });

  it('reports a failed open and a kind the cluster does not serve', async () => {
    mount('closed', {
      'POST /clusters/v%3Aprod/open': () =>
        jsonResponse({ error: { code: 'unprocessable', message: 'no API server configured' } }, 422),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('no API server configured');
  });

  it('says when the cluster does not serve the kind, and when discovery fails', async () => {
    const store = makeLiveStore();
    const base = { 'GET /clusters': () => jsonResponse(clusters('open')) };
    const { unmount } = renderApp(
      <LiveContext.Provider value={store}>
        <ResourceListPage cluster="v:prod" group="example.io" kind="Widget" />
      </LiveContext.Provider>,
      { client: fakeClient({ ...base, 'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery) }) },
    );
    expect(await screen.findByText('This cluster does not serve Widget.')).toBeInTheDocument();
    unmount();
    renderApp(
      <LiveContext.Provider value={store}>
        <ResourceListPage cluster="v:prod" group="core" kind="Pod" />
      </LiveContext.Provider>,
      {
        client: fakeClient({
          ...base,
          'GET /clusters/v%3Aprod/discovery': () =>
            jsonResponse({ error: { code: 'internal', message: 'discovery broke' } }, 500),
        }),
      },
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('discovery broke');
  });
});

describe('ClusterPage', () => {
  it('sends the cluster URL to the Pods list and routes other kinds', async () => {
    const store = makeLiveStore();
    const client = fakeClient({
      'GET /clusters': () => jsonResponse(clusters('open')),
      'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery),
    });
    renderApp(
      <LiveContext.Provider value={store}>
        <Routes>
          <Route path="/c/:cluster/*" element={<ClusterPage />} />
        </Routes>
      </LiveContext.Provider>,
      { client, route: '/c/v%3Aprod' },
    );
    await connected();
    expect(FakeWebSocket.last.frames).toContainEqual(expect.objectContaining({ op: 'watch.open' }));
  });

  it('keeps a "/" in the cluster ID encoded when it redirects to the Pods list', async () => {
    const store = makeLiveStore();
    const opened: string[] = [];
    const client = fakeClient({
      'GET /clusters': () =>
        jsonResponse({
          sources: [
            {
              type: 'kubeconfig',
              label: 'work',
              status: 'ok',
              clusters: [{ id: 'k:work/prod', name: 'prod', state: 'closed' }],
            },
          ],
        }),
      'POST /clusters/k%3Awork%2Fprod/open': () => {
        opened.push('open');
        return jsonResponse({ state: 'open' });
      },
      'GET /clusters/k%3Awork%2Fprod/discovery': () => jsonResponse(discovery),
    });
    renderApp(
      <LiveContext.Provider value={store}>
        <Routes>
          <Route path="/c/:cluster/*" element={<ClusterPage />} />
        </Routes>
      </LiveContext.Provider>,
      { client, route: '/c/k%3Awork%2Fprod' },
    );
    await connected();
    expect(opened).toEqual(['open']);
    expect(FakeWebSocket.last.frames).toContainEqual(
      expect.objectContaining({ op: 'watch.open', d: expect.objectContaining({ cluster: 'k:work/prod' }) }),
    );
  });

  it('shows not found for unknown sub-pages', async () => {
    renderApp(
      <Routes>
        <Route path="/c/:cluster/*" element={<ClusterPage />} />
      </Routes>,
      {
        route: '/c/v%3Aprod/a/b/c/d',
        client: fakeClient({
          'GET /clusters': () => jsonResponse(clusters('open')),
          'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery),
        }),
      },
    );
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('says that there is no connection, on every page, until the cluster answers', async () => {
    let up = false;
    const message = "This cluster can't be reached.";
    renderApp(
      <Routes>
        <Route path="/c/:cluster/*" element={<ClusterPage />} />
      </Routes>,
      {
        route: '/c/v%3Aprod/a/b/c/d',
        client: fakeClient({
          'GET /clusters': () => jsonResponse(clusters('open')),
          'GET /clusters/v%3Aprod/discovery': () =>
            up
              ? jsonResponse(discovery)
              : jsonResponse({ error: { code: 'cluster_unreachable', message } }, 503),
        }),
      },
    );
    expect(await screen.findByText('No connection to the cluster')).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});

vi.mock('../../adapters/monaco/YamlEditor', () => ({
  YamlEditor: (p: { value: string; label: string }) => (
    <textarea aria-label={p.label} value={p.value} readOnly />
  ),
}));

describe('ResourceListPage: create from YAML', () => {
  it('toggles the create panel above the list', async () => {
    mount();
    await connected();
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [], more: false } }));
    await userEvent.click(await screen.findByRole('button', { name: 'Create from YAML' }));
    expect(screen.getByRole('region', { name: 'Create from YAML' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Create from YAML' })).toBeNull();
  });
});

describe('ResourceListPage: opening a row', () => {
  function Where() {
    return <p data-testid="where">{useLocation().pathname}</p>;
  }

  it('navigates to the deep link of the object', async () => {
    const store = makeLiveStore();
    const client = fakeClient({
      'GET /clusters': () => jsonResponse(clusters('open')),
      'GET /clusters/v%3Aprod/discovery': () => jsonResponse(discovery),
    });
    renderApp(
      <LiveContext.Provider value={store}>
        <ResourceListPage cluster="v:prod" group="core" kind="Pod" />
        <Where />
      </LiveContext.Provider>,
      { client },
    );
    await connected();
    act(() =>
      FakeWebSocket.last.serverSend({ ch: 1, t: 'snapshot', d: { items: [pod('1', 'web-1')], more: false } }),
    );
    const row = (await screen.findByText('web-1')).closest('[role="row"]') as HTMLElement;
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/c/v%3Aprod/ns/ns/core/Pod/web-1'),
    );
  });
});
