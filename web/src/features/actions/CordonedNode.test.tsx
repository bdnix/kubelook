import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { K8sObject } from '../../state/live';
import { jobServer } from '../../test/jobs';
import { fakeClient, jsonResponse, renderApp } from '../../test/render';
import { jobsOf } from '../jobs/useJobs';
import { CordonedNode } from './CordonedNode';

const node = (unschedulable?: boolean) => ({ metadata: { name: 'n1' }, spec: { unschedulable } });
const pod = (name: string, phase = 'Running', owner = 'ReplicaSet'): K8sObject => ({
  metadata: { name, ownerReferences: [{ kind: owner }] },
  status: { phase },
});
const stay = [pod('agent', 'Running', 'DaemonSet'), pod('etcd', 'Running', 'Node'), pod('done', 'Succeeded')];

function mount(pods: K8sObject[], opts: { cordoned?: boolean; allowed?: boolean } = {}) {
  const server = jobServer();
  renderApp(<CordonedNode cluster="c" node={node(opts.cordoned ?? true)} pods={pods} />, {
    socket: server.socket,
    client: fakeClient({
      'POST /clusters/c/access': () => jsonResponse({ results: [{ allowed: opts.allowed ?? true }] }),
    }),
  });
  return server;
}

it('says which pods are left, and continues the drain', async () => {
  const server = mount([...'abcdefg'].map((n) => pod(n)).concat(stay));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'This node takes no new pods, and 7 pods are still on it',
  );
  expect(screen.getByRole('alert')).toHaveTextContent('a, b, c, d, e and 2 more');
  await userEvent.click(await screen.findByRole('button', { name: 'Continue drain' }));
  const dialog = screen.getByRole('dialog', { name: 'Drain Node n1?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Drain' }));
  expect(await server.request()).toMatchObject({ cluster: 'c', type: 'drain', params: { node: 'n1' } });
  server.tell({});
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull()); // this tab drains it now
});

it('closes the question without a drain', async () => {
  const server = mount([pod('a')]);
  expect(screen.getByRole('alert')).toHaveTextContent('1 pod is still on it');
  await userEvent.click(await screen.findByRole('button', { name: 'Continue drain' }));
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(server.asked()).toEqual([]);
});

it('offers nothing to a user who may not evict', async () => {
  mount([pod('a')], { allowed: false });
  await act(() => new Promise((r) => setTimeout(r, 20)));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('says nothing of a node that is drained, or not cordoned, or that this tab drains', () => {
  mount(stay);
  expect(screen.queryByRole('alert')).toBeNull();
  mount([pod('a')], { cordoned: false });
  expect(screen.queryByRole('alert')).toBeNull();
  const server = mount([pod('b')]);
  act(() =>
    jobsOf(server.socket).store.setState({
      jobs: [
        {
          id: 'j',
          cluster: 'c',
          type: 'drain',
          target: { name: 'n1' },
          status: 'running',
          progress: { done: 0, total: 1, text: '' },
          message: '',
        },
      ],
    }),
  );
  expect(screen.queryByRole('alert')).toBeNull();
});
