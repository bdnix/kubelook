import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lists, resetLists } from '../../test/liveLists';
import { createClient } from '../../api/client';
import { jsonResponse, renderApp } from '../../test/render';
import { MetricsPanel } from './MetricsPanel';

vi.mock('../../state/useLive', () => import('../../test/liveLists'));

const MI = 2 ** 20;
function mount(kind: string, object: Record<string, unknown>, answers: Record<string, unknown>) {
  const asked: string[] = [];
  const { container } = renderApp(<MetricsPanel cluster="c" kind={kind} object={object} />, {
    client: createClient({
      fetch: vi.fn((input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://x');
        const path = url.pathname.replace('/api/v1/clusters/c/', '');
        asked.push(`${path}${url.search}`);
        return Promise.resolve(path in answers ? jsonResponse(answers[path]) : jsonResponse({}, 404));
      }),
    }),
  });
  return { container, asked };
}
const tile = (label: string) => screen.getAllByText(label)[0]?.closest('.dash-tile');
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
const series = { available: true, times: [1, 2], series: [{ name: 'web', values: [1, 2] }] };

describe('MetricsPanel', () => {
  beforeEach(resetLists);

  it('a pod shows its numbers beside what it asked for, and its last hour', async () => {
    const container = {
      name: 'a',
      resources: { requests: { cpu: '100m', memory: '64Mi' }, limits: { cpu: '1', memory: '256Mi' } },
    };
    const { asked } = mount(
      'Pod',
      {
        metadata: { name: 'web', namespace: 'ns' },
        spec: { containers: [container] },
        status: {
          phase: 'Running',
          containerStatuses: [{ name: 'a', ready: true, restartCount: 9, state: { running: {} } }],
        },
      },
      {
        'metrics/pods': {
          available: true,
          items: [{ namespace: 'ns', name: 'web', cpuMillicores: 250, memoryBytes: 128 * MI }],
        },
        'metrics/series': series,
      },
    );
    await waitFor(() => expect(tile('CPU')).toHaveTextContent('CPU250mrequests 100m'));
    expect(tile('Memory')).toHaveTextContent('Memory128Milimit 256Mi');
    expect(tile('Containers')).toHaveTextContent('Containers1 of 1 ready');
    expect(tile('Restarts')).toHaveAttribute('data-tone', 'warning');
    for (const name of ['CPU', 'Memory', 'Network'])
      expect(await screen.findByRole('region', { name })).toHaveTextContent('last hour');
    expect(asked).toContain('metrics/series?metric=network&by=pod&minutes=60&namespace=ns&names=web');
  });

  it('a pod that is done is not a failure, and one without metrics has no charts', async () => {
    mount(
      'Pod',
      {
        metadata: { name: 'job', namespace: 'ns' },
        spec: { containers: [{ name: 'a' }] },
        status: {
          phase: 'Succeeded',
          containerStatuses: [{ name: 'a', ready: false, state: { terminated: { reason: 'Completed' } } }],
        },
      },
      { 'metrics/pods': { available: false, items: [] }, 'metrics/series': { ...series, available: false } },
    );
    expect(tile('Containers')).not.toHaveAttribute('data-tone');
    expect(tile('CPU')).toHaveTextContent('CPU–no request');
    expect(tile('Memory')).toHaveTextContent('Memory–no limit');
    await Promise.resolve();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('a node shows its usage against what it can give to pods', async () => {
    lists.pods = [{ metadata: { name: 'p1' } }, { metadata: { name: 'p2' } }];
    mount(
      'Node',
      { metadata: { name: 'n1' }, status: { allocatable: { cpu: '4', memory: '8Gi', pods: '58' } } },
      {
        discovery,
        'metrics/nodes': {
          available: true,
          items: [{ name: 'n1', cpuMillicores: 3200, memoryBytes: 7.5 * 1024 * MI }],
        },
        'metrics/series': series,
      },
    );
    await waitFor(() => expect(tile('CPU')).toHaveTextContent('CPU80%3.2 of 4'));
    expect(tile('CPU')).toHaveAttribute('data-tone', 'warning');
    expect(tile('Memory')).toHaveTextContent('Memory94%7.5Gi of 8Gi');
    expect(tile('Memory')).toHaveAttribute('data-tone', 'error');
    await waitFor(() => expect(tile('Pods')).toHaveTextContent('Pods2room for 58'));
    const chart = await screen.findByRole('table', { name: 'Memory: values' });
    expect(within(chart).getByRole('button', { name: 'Memory' })).toBeInTheDocument();
  });

  it('shows nothing for other kinds', () => {
    expect(
      mount('Deployment', { metadata: { name: 'x' } }, {}).container.querySelector('.dash-page'),
    ).toBeNull();
  });
});
