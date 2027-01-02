import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { FakeWebSocket } from '../../test/FakeWebSocket';
import { makeSocket } from '../../test/socket';
import { SocketContext } from '../../ws/context';
import { renderApp } from '../../test/render';
import { helmApi, release } from '../../test/helm';
import { ReleasesPage } from './ReleasesPage';

vi.mock('../../adapters/monaco/YamlEditor', () => ({
  YamlEditor: (p: { value: string; onChange: (v: string) => void; label: string }) => (
    <textarea aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));

function mount(api = helmApi()) {
  const socket = makeSocket();
  renderApp(
    <SocketContext.Provider value={socket}>
      <Routes>
        <Route path="/c/:cluster/helm" element={<ReleasesPage cluster="c" />} />
      </Routes>
    </SocketContext.Provider>,
    { client: api.client, route: '/c/c/helm' },
  );
  return api;
}

describe('ReleasesPage', () => {
  it('lists the releases with their columns', async () => {
    mount();
    const table = await screen.findByRole('table', { name: 'Releases' });
    const row = within(table).getByRole('row', { name: /web/ });
    for (const text of ['web', 'team-a', 'deployed', 'web 1.1.0', '2.1', '2']) {
      expect(within(row).getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Name', 'Namespace', 'Status', 'Chart', 'App version', 'Revision', 'Updated']);
  });

  it('says the console uses Helm 4 and manages releases made by Helm 3', async () => {
    mount();
    expect(await screen.findByText(/Helm 4/)).toHaveTextContent(/Releases made by Helm 3/);
  });

  it('says there are no releases', async () => {
    mount(helmApi({ releases: [] }));
    expect(await screen.findByText('There are no Helm releases in this cluster.')).toBeInTheDocument();
  });

  it('reads the releases again when one of them changes, and when changes may have been missed', async () => {
    const api = mount();
    await screen.findByRole('table', { name: 'Releases' });
    const reads = () =>
      api.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/helm/releases')).length;
    const server = FakeWebSocket.last;
    act(() => server.serverOpen());
    const open = server.frames.find((f) => f.op === 'changes.open');
    expect(open?.d).toEqual({ cluster: 'c', what: 'helm' });
    const ch = open?.ch ?? 0;
    act(() => server.serverSend({ ch, t: 'opened' }));
    expect(reads()).toBe(1);
    act(() => server.serverSend({ ch, t: 'changed', d: {} }));
    await waitFor(() => expect(reads()).toBe(2));
    act(() => server.serverSend({ ch, t: 'opened' })); // the connection was lost, and is back
    await waitFor(() => expect(reads()).toBe(3));
  });

  it('says so when the user may not watch the releases, and reads them on request', async () => {
    const api = mount();
    await screen.findByRole('table', { name: 'Releases' });
    act(() => FakeWebSocket.last.serverOpen());
    act(() => FakeWebSocket.last.serverSend({ ch: 1, t: 'error', d: { code: 'forbidden', message: 'no' } }));
    expect(await screen.findByText(/this list does not change by itself/)).toBeInTheDocument();
    const before = api.calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(api.calls.length).toBe(before + 1));
  });

  it('opens the details of a release', async () => {
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'web' }));
    expect(await screen.findByRole('region', { name: 'Release web' })).toBeInTheDocument();
  });

  it('shows the release the server lists next to a failed one', async () => {
    mount(helmApi({ releases: [release(), release({ name: 'broken', status: 'failed' })] }));
    expect(await screen.findByText('failed')).toBeInTheDocument();
  });

  it('opens the install dialog and closes it again', async () => {
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'Install a chart' }));
    const dialog = await screen.findByRole('dialog', { name: 'Install a chart' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('closes the details of a release', async () => {
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'web' }));
    const details = await screen.findByRole('region', { name: 'Release web' });
    await userEvent.click(within(details).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Release web' })).toBeNull();
  });
});
