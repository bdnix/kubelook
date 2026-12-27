import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lists, resetLists } from '../../test/liveLists';
import { createClient } from '../../api/client';
import { jsonResponse, renderApp } from '../../test/render';
import { OverviewPage } from './OverviewPage';

vi.mock('../../state/useLive', () => import('../../test/liveLists'));
vi.mock('../../lib/clock', () => ({ useNow: () => Date.parse('2026-12-27T10:00:00Z') }));

const at = '2026-12-27T09:00:00Z';
const served = (group: string, resource: string, kind: string, namespaced = true) => ({
  group,
  version: 'v1',
  resource,
  kind,
  namespaced,
  verbs: ['list'],
  preferred: true,
  servedVersions: ['v1'],
});
const discovery = {
  serverVersion: 'v1.35.0',
  resources: [
    served('', 'pods', 'Pod'),
    served('', 'nodes', 'Node', false),
    served('events.k8s.io', 'events', 'Event'),
    served('apps', 'deployments', 'Deployment'),
    served('kustomize.toolkit.fluxcd.io', 'kustomizations', 'Kustomization'),
    served('karpenter.sh', 'nodepools', 'NodePool', false),
    served('ricoberger.de', 'vaultsecrets', 'VaultSecret'),
  ],
};
const ready = (status: string) => ({ conditions: [{ type: 'Ready', status }] });
const node = (name: string, status = 'True', spec: object = {}) => ({
  metadata: { name },
  spec,
  status: { ...ready(status), allocatable: { cpu: '4', memory: '8Gi' } },
});
const pod = (name: string, status: object, spec: object = { nodeName: 'n1' }) => ({
  metadata: { name, namespace: 'shop', creationTimestamp: at, uid: name },
  spec,
  status,
});
const up = { phase: 'Running', containerStatuses: [{ name: 'a', ready: true, state: { running: {} } }] };
const crash = {
  phase: 'Running',
  containerStatuses: [{ name: 'a', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } }],
};

function mount(over: Record<string, unknown> = {}) {
  const urls: string[] = [];
  const answers: Record<string, unknown> = {
    discovery,
    modules: { modules: [] },
    'helm/releases': { releases: [] },
    'metrics/nodes': { available: false, items: [] },
    'metrics/pods': { available: false, items: [] },
    'metrics/series': { available: false, times: [], series: [] },
    ...over,
  };
  renderApp(<OverviewPage cluster="c" />, {
    client: createClient({
      fetch: vi.fn((input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://x');
        const path = url.pathname.replace('/api/v1/clusters/c/', '');
        urls.push(`${path}${url.search}`);
        return Promise.resolve(path in answers ? jsonResponse(answers[path]) : jsonResponse({}, 404));
      }),
    }),
  });
  return urls;
}
const tile = (label: string) =>
  screen
    .getAllByText(label)
    .map((l) => l.closest('.dash-tile'))
    .find((t) => t !== null);

describe('OverviewPage', () => {
  beforeEach(resetLists);

  it('shows the size of the cluster, what is wrong with it and where to go', async () => {
    lists.nodes = [node('n1'), node('n2', 'False', { unschedulable: true })];
    lists.pods = [
      pod('web-1', up),
      pod('web-2', crash),
      pod('gone', { phase: 'Succeeded' }),
      pod('p', { phase: 'Pending' }, {}),
    ];
    lists.deployments = [
      {
        metadata: { name: 'web' },
        spec: { replicas: 1 },
        status: {
          availableReplicas: 1,
          readyReplicas: 1,
          updatedReplicas: 1,
          replicas: 1,
          conditions: [{ type: 'Available', status: 'True' }],
        },
      },
      {
        metadata: { name: 'bad' },
        spec: { replicas: 1 },
        status: { conditions: [{ type: 'Available', status: 'False' }] },
      },
    ];
    mount();
    expect(
      await screen.findByText('Kubernetes v1.35.0 · 2 nodes · 1 namespace with pods'),
    ).toBeInTheDocument();
    expect(tile('Nodes')).toHaveTextContent('Nodes1 of 2 ready1 cordoned');
    expect(tile('Nodes')).toHaveAttribute('href', '/c/c/core/Node');
    expect(tile('Pods')).toHaveTextContent('Pods1 of 3 running1 failing, 1 pending');
    expect(tile('Workloads')).toHaveTextContent('Workloads1 of 2 healthy');
    expect(screen.getByRole('link', { name: 'Pending' })).toHaveAttribute(
      'href',
      `/c/c/core/Pod?filter=${encodeURIComponent('status.phase = Pending')}`,
    );
    const wrong = within(screen.getByRole('list', { name: 'Needs attention' }));
    expect(wrong.getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['n2', '/c/c/core/Node/n2'],
      ['web-2', '/c/c/ns/shop/core/Pod/web-2'],
      ['p', '/c/c/ns/shop/core/Pod/p'],
    ]);
    expect(
      screen.getByRole('img', { name: 'Pods by state: 1 Running, 1 Pending, 1 Failing, 1 Completed' }),
    ).toBeInTheDocument();
  });

  it('with metrics shows the load, the fullest nodes first', async () => {
    lists.nodes = [node('n1'), node('n2'), node('n3')];
    lists.pods = [pod('web-1', up)];
    mount({
      'metrics/nodes': {
        available: true,
        items: [
          { name: 'n1', cpuMillicores: 1000, memoryBytes: 2 ** 30 },
          { name: 'n2', cpuMillicores: 3000, memoryBytes: 2 ** 30 },
        ],
      },
      'metrics/pods': {
        available: true,
        items: [
          { namespace: 'shop', name: 'web-1', cpuMillicores: 500, memoryBytes: 2 ** 20 },
          { namespace: 'pay', name: 'x', cpuMillicores: 100, memoryBytes: 2 ** 30 },
        ],
      },
    });
    await waitFor(() => expect(tile('CPU')).toHaveTextContent('CPU33%4 of 12 cores'));
    const rows = within(screen.getByRole('table', { name: 'Nodes' }))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => r.textContent)).toEqual(['n275%13%0', 'n125%13%1', 'n3––0']);
    // no Prometheus: the numbers of now
    const now = within(screen.getByRole('region', { name: 'Memory by namespace' }));
    expect(now.getAllByRole('meter').map((m) => m.getAttribute('aria-label'))).toEqual(['pay', 'shop']);
    expect(screen.queryByRole('radio', { name: '6 h' })).toBeNull();
  });

  it('with a Prometheus draws the usage of each namespace over the chosen time', async () => {
    lists.nodes = [node('n1')];
    lists.pods = [pod('web-1', up)];
    const urls = mount({
      'metrics/nodes': {
        available: true,
        items: [{ name: 'n1', cpuMillicores: 1000, memoryBytes: 2 ** 30 }],
      },
      'metrics/series': {
        available: true,
        times: [1, 2],
        series: [
          { name: 'pay', values: [1, null] },
          { name: 'shop', values: [2, 3] },
        ],
        others: { count: 3, values: [1, 1] },
      },
    });
    const chart = await screen.findByRole('table', { name: 'CPU by namespace: values' });
    expect(
      within(chart)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['pay', 'shop', '3 others']);
    await userEvent.click(screen.getByRole('radio', { name: '6 h' }));
    await waitFor(() => expect(urls).toContain('metrics/series?metric=cpu&by=namespace&minutes=360'));
  });

  it('links an event to its object when the cluster serves its kind, and shows each once', async () => {
    const event = (name: string, regarding: object, minutes: number) => ({
      metadata: { uid: `${name}-${minutes}` },
      type: 'Warning',
      reason: 'BackOff',
      note: `about ${name}`,
      series: { count: 4, lastObservedTime: new Date(Date.parse(at) + minutes * 60_000).toISOString() },
      regarding: { name, namespace: 'shop', ...regarding },
    });
    lists.pods = 'error';
    lists.events = [
      event('web-1', { kind: 'Pod', apiVersion: 'v1' }, 1),
      event('web-1', { kind: 'Pod', apiVersion: 'v1' }, 5),
      event('n1', { kind: 'Node', apiVersion: 'v1' }, 4),
      event('w', { kind: 'Widget', apiVersion: 'example.com/v1' }, 3),
    ];
    mount();
    const list = within(await screen.findByRole('list', { name: 'Latest events' }));
    const rows = list.getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'BackOff web-1about web-1×455m',
      'BackOff n1about n1×456m',
      'BackOff wabout w×457m',
    ]);
    expect(list.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/c/c/ns/shop/core/Pod/web-1',
      '/c/c/core/Node/n1',
    ]);
    expect(screen.queryByText('Pods by state')).toBeNull();
  });

  it('counts what fails in the modules that are there', async () => {
    const kind = (group: string, resource: string, k: string) => ({
      group,
      version: 'v1',
      resource,
      kind: k,
      namespaced: true,
    });
    lists.nodes = [node('n1')];
    lists.kustomizations = [{ status: ready('False') }, { status: ready('True') }];
    lists.nodepools = [{ status: ready('True') }];
    lists.vaultsecrets = [
      { metadata: { name: 'v' }, status: { conditions: [{ type: 'SecretCreated', status: 'False' }] } },
    ];
    mount({
      modules: {
        modules: [
          {
            name: 'flux',
            active: true,
            kinds: [kind('kustomize.toolkit.fluxcd.io', 'kustomizations', 'Kustomization')],
          },
          { name: 'karpenter', active: true, kinds: [kind('karpenter.sh', 'nodepools', 'NodePool')] },
          {
            name: 'vaultSecrets',
            active: true,
            kinds: [kind('ricoberger.de', 'vaultsecrets', 'VaultSecret')],
          },
        ],
      },
      'helm/releases': { releases: [{ status: 'failed' }, { status: 'deployed' }] },
    });
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Platform' }))
          .getAllByRole('listitem')
          .map((l) => l.textContent),
      ).toEqual([
        'Flux1 of 2 objects healthy1 failing',
        'Helm1 of 2 releases healthy1 failing',
        'Karpenter1 of 1 NodePools healthyHealthy',
        'Vault secrets0 of 1 secrets healthy1 failing',
      ]),
    );
  });

  it('leaves out what the user may not list, and explains when nothing is left', async () => {
    lists.pods = 'error';
    lists.nodes = [node('n1')];
    lists.events = 'error';
    mount();
    expect(await screen.findByRole('table', { name: 'Nodes' })).toBeInTheDocument();
    expect(screen.queryByText('Pods by state')).toBeNull();
    expect(screen.queryByText('Latest events')).toBeNull();
  });

  it('without any right to the whole cluster says what it needs', async () => {
    lists.pods = 'error';
    lists.nodes = 'error';
    lists.events = 'error';
    mount();
    expect(await screen.findByText('There is no overview with your rights.')).toBeInTheDocument();
  });

  it('shows that it loads', () => {
    lists.pods = 'loading';
    mount();
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
  });
});
