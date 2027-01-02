import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { jobServer } from '../../test/jobs';
import { renderApp } from '../../test/render';
import { BulkBar, bulkActionsFor, MAX_BULK } from './BulkBar';

const obj = (name: string, namespace = 'ns') => ({ metadata: { name, namespace, uid: `uid-${name}` } });

function mount(props: Partial<Parameters<typeof BulkBar>[0]> = {}) {
  const server = jobServer();
  const onDone = vi.fn();
  renderApp(
    <BulkBar
      cluster="v:prod"
      group=""
      version="v1"
      resource="pods"
      kind="Pod"
      objects={[obj('a'), obj('b', 'other')]}
      onDone={onDone}
      clipboard={{ writeText: vi.fn(() => Promise.resolve()) }}
      {...props}
    />,
    { socket: server.socket },
  );
  return { server, onDone };
}

describe('bulkActionsFor', () => {
  it('offers the actions that are valid for the kind', () => {
    expect(bulkActionsFor('', 'Node')).toEqual(['cordon', 'uncordon', 'drain', 'label', 'delete']);
    expect(bulkActionsFor('apps', 'Deployment')).toEqual(['restart', 'label', 'delete']);
    expect(bulkActionsFor('apps', 'DaemonSet')).toEqual(['restart', 'label', 'delete']);
    expect(bulkActionsFor('', 'Pod')).toEqual(['label', 'delete']);
    expect(bulkActionsFor('batch', 'CronJob')).toEqual(['label', 'delete']);
  });
});

describe('BulkBar', () => {
  it('shows nothing without a selection', () => {
    mount({ objects: [] });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('counts the selection and offers the actions of the kind', () => {
    mount();
    const bar = screen.getByRole('toolbar', { name: 'Bulk actions' });
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    expect(
      within(bar)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Label…', 'Delete']);
  });

  it('nodes get cordon, uncordon and drain', () => {
    mount({ group: '', resource: 'nodes', kind: 'Node', objects: [obj('n1', '')] });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Cordon',
      'Uncordon',
      'Drain…',
      'Label…',
      'Delete',
    ]);
  });

  it('confirming starts a bulk job with every target', async () => {
    const m = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete 2 Pods' });
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['ns/a', 'other/b']);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete 2 objects' }));

    expect(await m.server.request()).toMatchObject({
      cluster: 'v:prod',
      type: 'bulk',
      params: {
        action: 'delete',
        targets: [
          { group: 'core', version: 'v1', resource: 'pods', namespace: 'ns', name: 'a' },
          { group: 'core', version: 'v1', resource: 'pods', namespace: 'other', name: 'b' },
        ],
      },
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    m.server.tell({});
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(m.onDone).toHaveBeenCalled();
  });

  it('sends the label parameters', async () => {
    const m = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Label…' }));
    await userEvent.type(screen.getByLabelText('Labels to add'), 'env=prod');
    await userEvent.click(screen.getByRole('button', { name: 'Label 2 objects' }));
    expect((await m.server.request()).params).toMatchObject({ params: { add: { env: 'prod' }, remove: [] } });
  });

  it('shows the server error and keeps the dialog open', async () => {
    const { server } = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete 2 objects' }));
    await server.request();
    server.refuse('Select fewer objects.');
    expect(await screen.findByRole('alert')).toHaveTextContent('Select fewer objects.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('cancel closes the dialog without a request', async () => {
    const m = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(m.server.asked()).toEqual([]);
  });

  it('refuses more than 500 objects', () => {
    mount({ objects: Array.from({ length: MAX_BULK + 1 }, (_, i) => obj(`p${i}`)) });
    expect(screen.getByText('Select at most 500 objects.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
  });
});
