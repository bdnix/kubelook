import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { jobServer } from '../../test/jobs';
import { renderApp } from '../../test/render';
import type { Job } from './jobs';
import { JobsPanel } from './JobsPanel';
import { jobsOf } from './useJobs';

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j1',
  cluster: 'v:prod',
  type: 'drain',
  target: { name: 'node-1' },
  params: { node: 'node-1' },
  status: 'running',
  progress: { done: 1, total: 3, text: 'Evicted 1 of 3 pods' },
  message: '',
  ...over,
});

function mount(...jobs: Job[]) {
  const server = jobServer();
  act(() => jobsOf(server.socket).store.setState({ jobs }));
  renderApp(<JobsPanel />, { socket: server.socket });
  return server;
}
const rows = () => within(screen.getByRole('region', { name: 'Jobs' })).getAllByRole('listitem');
const nothing = { done: 0, total: 0, text: '' };

describe('JobsPanel', () => {
  it('shows nothing without jobs', () => {
    mount();
    expect(screen.queryByRole('region', { name: 'Jobs' })).toBeNull();
  });

  it('lists jobs with their status, progress and message', () => {
    mount(job(), job({ id: 'j0', status: 'failed', message: 'Node not found', progress: nothing }));
    const [first, second] = rows() as [HTMLElement, HTMLElement];
    expect(within(first).getByText('Running')).toBeInTheDocument();
    expect(within(first).getByText('Evicted 1 of 3 pods')).toBeInTheDocument();
    expect(within(first).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    expect(within(first).queryByRole('button')).toBeNull();
    expect(within(second).getByText('Failed')).toBeInTheDocument();
    expect(within(second).getByText('Node not found')).toBeInTheDocument();
  });

  it('Retry asks for the same again, and the new job takes the place of the failed one', async () => {
    const server = mount(job({ status: 'failed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const request = await server.request();
    expect(request).toMatchObject({ cluster: 'v:prod', type: 'drain', params: { node: 'node-1' } });
    expect(request.id).not.toBe('j1');
    server.tell({ progress: nothing });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expect(rows()).toHaveLength(1);
    expect(screen.getByText('Running')).toBeInTheDocument();
  });

  it('shows why Retry was refused', async () => {
    const server = mount(job({ status: 'failed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await server.request();
    server.refuse('There is no such node.');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no such node.');
    expect(rows()).toHaveLength(1);
  });

  it('a failed upgrade can be rolled back to where it started', async () => {
    const server = mount(
      job({
        type: 'helm-upgrade',
        status: 'failed',
        target: { name: 'web', namespace: 'shop', revision: 3 },
        params: {},
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Rollback' }));
    expect(await server.request()).toMatchObject({
      type: 'helm-rollback',
      params: { namespace: 'shop', name: 'web', revision: 3 },
    });
  });

  it('lists what failed of many objects, and Retry takes only those and what was not reached', async () => {
    const t = (name: string, namespace = 'ns') => ({
      group: 'core',
      version: 'v1',
      resource: 'pods',
      namespace,
      name,
    });
    const server = mount(
      job({
        type: 'bulk',
        status: 'failed',
        target: { name: 'delete 4 objects' },
        params: { action: 'delete', targets: [t('a'), t('b'), t('c', ''), t('d')] },
        progress: {
          done: 3,
          total: 4,
          text: 'Processed 3 of 4 items',
          failures: [{ name: 'ns/b', message: 'forbidden' }],
        },
      }),
    );
    expect(screen.getByText('ns/b')).toBeInTheDocument();
    expect(screen.getByText('forbidden')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect((await server.request()).params).toEqual({ action: 'delete', targets: [t('b'), t('d')] });
    server.tell({});
    expect(await screen.findByText('Bulk delete 2 objects')).toBeInTheDocument();
  });

  it('offers nothing for a job whose parameters are gone, or that the page lost touch with', () => {
    mount(
      job({ status: 'failed', params: undefined }),
      job({ id: 'j2', status: 'lost', message: 'This page lost touch with the action.' }),
    );
    expect(screen.getByText('Lost touch')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
