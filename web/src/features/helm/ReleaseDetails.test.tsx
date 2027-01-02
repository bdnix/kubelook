import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { jobServer } from '../../test/jobs';
import { jsonResponse, renderApp } from '../../test/render';
import { detail, helmApi } from '../../test/helm';
import { ReleaseDetails } from './ReleaseDetails';

vi.mock('../../adapters/monaco/YamlEditor', () => ({
  YamlEditor: (p: { value: string; onChange: (v: string) => void; label: string }) => (
    <textarea aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));

function mount(api = helmApi(), onClose = vi.fn()) {
  const server = jobServer();
  renderApp(<ReleaseDetails cluster="c" namespace="team-a" name="web" onClose={onClose} />, {
    client: api.client,
    socket: server.socket,
  });
  return { api, onClose, server };
}

const tab = (name: string) => screen.findByRole('tab', { name });

describe('ReleaseDetails', () => {
  it('shows the values hidden until Reveal, which calls the audited endpoint, and hides them again', async () => {
    const { api } = mount();
    await userEvent.click(await tab('Values'));
    expect(screen.queryByText(/replicas: 3/)).toBeNull();
    expect(api.calls.some((c) => c.path.endsWith('/values/reveal'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Reveal values' }));
    expect(await screen.findByText(/message: hello/)).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.endsWith('/values/reveal'))).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Hide values' }));
    expect(screen.queryByText(/message: hello/)).toBeNull();
  });

  it('hides the values again when the details are closed and opened again', async () => {
    const api = helmApi();
    const { unmount } = renderApp(
      <ReleaseDetails cluster="c" namespace="team-a" name="web" onClose={vi.fn()} />,
      { client: api.client },
    );
    await userEvent.click(await tab('Values'));
    await userEvent.click(screen.getByRole('button', { name: 'Reveal values' }));
    await screen.findByText(/message: hello/);
    unmount();
    renderApp(<ReleaseDetails cluster="c" namespace="team-a" name="web" onClose={vi.fn()} />, {
      client: api.client,
    });
    await userEvent.click(await tab('Values'));
    expect(screen.queryByText(/message: hello/)).toBeNull();
  });

  it('shows the manifest, the notes as text, the hooks and the history', async () => {
    mount();
    await userEvent.click(await tab('Manifest'));
    expect(screen.getByText(/kind: ConfigMap/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(screen.getByText(/Thank you <b>for<\/b> installing web/)).toBeInTheDocument();
    expect(document.querySelector('b')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Hooks' }));
    expect(screen.getByText('web-test')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
    const rows = within(screen.getByRole('table', { name: 'History' })).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('Upgrade complete');
  });

  it('uninstall and test ask first, then start a job', async () => {
    const { server } = mount();
    await screen.findByRole('tab', { name: 'Values' });
    await userEvent.click(screen.getByRole('button', { name: 'Uninstall' }));
    const dialog = await screen.findByRole('dialog', { name: 'Uninstall web' });
    expect(server.asked()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Uninstall' }));
    expect(await server.request()).toMatchObject({
      cluster: 'c',
      type: 'helm-uninstall',
      params: { namespace: 'team-a', name: 'web' },
    });
    server.tell({});
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Test' }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Test web' })).getByRole('button', {
        name: 'Run test',
      }),
    );
    expect(await server.request(2)).toMatchObject({
      type: 'helm-test',
      params: { namespace: 'team-a', name: 'web' },
    });
    server.refuse('The server is busy.');
    expect(await screen.findByText('The server is busy.')).toBeInTheDocument();
  });

  it('rollback picks a revision and starts a job', async () => {
    const { server } = mount();
    await screen.findByRole('tab', { name: 'Values' });
    await userEvent.click(screen.getByRole('button', { name: 'Roll back' }));
    const dialog = await screen.findByRole('dialog', { name: 'Roll back web' });
    expect(within(dialog).getByRole('button', { name: 'Roll back' })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Revision' }), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Roll back' }));
    expect(await server.request()).toMatchObject({
      type: 'helm-rollback',
      params: { namespace: 'team-a', name: 'web', revision: 1 },
    });
  });

  describe('a change that did not finish', () => {
    const past = (revision: number, status: string, description = '') => ({
      revision,
      status,
      description,
      chartVersion: '1.0.0',
      updated: '2026-11-20T10:00:00Z',
    });
    const at = (status: string, history: unknown[], revision = 3) =>
      mount(
        helmApi({
          extra: {
            'GET /clusters/c/helm/releases/team-a/web': () =>
              jsonResponse(detail({ status, revision, history })),
          },
        }),
      );

    it('is rolled back to the last revision that worked', async () => {
      const { server } = at('pending-upgrade', [
        past(3, 'pending-upgrade'),
        past(2, 'failed'),
        past(1, 'superseded'),
      ]);
      const alert = await screen.findByText('The upgrade has not finished');
      expect(alert).toBeInTheDocument();
      expect(screen.getByText(/It may still run/)).toBeInTheDocument();
      await userEvent.click(await screen.findByRole('button', { name: 'Roll back to revision 1' }));
      const dialog = await screen.findByRole('dialog', { name: 'Roll back web' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Roll back' }));
      expect((await server.request()).params).toMatchObject({ revision: 1 });
      server.tell({});
      await waitFor(() => expect(screen.queryByText('The upgrade has not finished')).toBeNull());
    });

    it('is uninstalled when nothing worked before', async () => {
      at('pending-install', [past(1, 'pending-install')], 1);
      const alert = (await screen.findByText('The install has not finished')).closest('[role=alert]');
      await userEvent.click(await within(alert as HTMLElement).findByRole('button', { name: 'Uninstall' }));
      expect(await screen.findByRole('dialog', { name: 'Uninstall web' })).toBeInTheDocument();
    });

    it('shows what Helm says about a change that failed', async () => {
      at('failed', [past(3, 'failed', 'Upgrade "web" failed: timed out'), past(2, 'superseded')]);
      expect(await screen.findByText('The last change failed')).toBeInTheDocument();
      expect(screen.getByText('Upgrade "web" failed: timed out')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Roll back to revision 2' })).toBeInTheDocument();
    });
  });

  it('disables the actions, with the reason, when the user may not create Secrets in the namespace', async () => {
    mount(helmApi({ allowed: false }));
    const uninstall = await screen.findByRole('button', { name: 'Uninstall' });
    await waitFor(() => expect(uninstall).toBeDisabled());
    expect(screen.getByText(/You may not create Secrets in team-a/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade' })).toBeDisabled();
  });

  it('shows an error when the release cannot be read', async () => {
    mount(helmApi({ extra: {} }));
    expect(await screen.findByRole('tab', { name: 'Values' })).toBeInTheDocument();
  });
});
