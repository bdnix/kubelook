import 'fake-indexeddb/auto';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { vaultStatusStore, type VaultStatus } from '../../state/vaultStatus';
import { fakeClient, jsonResponse, renderApp } from '../../test/render';
import { openVaultStore, type VaultStore } from './vaultStore';
import { Vaults } from './Vaults';

const vault = (id: string, over: Partial<VaultStatus> = {}): VaultStatus => ({
  id,
  label: `${id}.example.com`,
  address: `https://${id}.example.com`,
  displayName: 'ada',
  entityId: 'e',
  expiresAt: new Date(Date.now() + 8 * 3600_000 + 60_000).toISOString(),
  ttlSeconds: 1,
  renewable: true,
  canRenew: true,
  neverExpires: false,
  warning: false,
  expired: false,
  ...over,
});

let store: VaultStore;
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  store = openVaultStore('u1');
  vaultStatusStore.getState().clear();
});

describe('Vaults', () => {
  it('is not there without a Vault', () => {
    renderApp(<Vaults />, { vaultStore: store });
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('says of each Vault how long its token lasts', () => {
    vaultStatusStore.getState().set(vault('main'));
    vaultStatusStore.getState().set(vault('eu', { expired: true, expiresAt: null, displayName: '' }));
    vaultStatusStore.getState().set(vault('lab', { neverExpires: true, expiresAt: null, canRenew: false }));
    renderApp(<Vaults />, { vaultStore: store });
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/main\.example\.comSigned in as ada, the token is valid for 8h/);
    expect(rows[1]).toHaveTextContent('eu.example.comthe token has expired');
    expect(rows[2]).toHaveTextContent('the token never expires');
    expect(screen.getAllByRole('button', { name: /^Renew/ })).toHaveLength(1);
  });

  it('renews, replaces and removes one Vault and leaves the others', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    vaultStatusStore.getState().set(vault('main'));
    vaultStatusStore.getState().set(vault('eu', { roles: ['sre'], mountPrefix: 'k8s/' }));
    await store.put({ id: 'vault:eu', kind: 'vault_token', label: 'eu', sealed: 'old', savedAt: '2026' });
    const base = fakeClient({
      'POST /credentials/vault/eu/renew': () =>
        jsonResponse({ vault: vault('eu', { displayName: 'renewed', roles: ['sre'], mountPrefix: 'k8s/' }) }),
      'POST /credentials/vault': () =>
        jsonResponse({ sealed: 'new', vault: vault('eu', { displayName: 'bob' }) }),
      'DELETE /credentials/vault/eu': () => new Response(null, { status: 204 }),
    });
    const client = {
      ...base,
      post: <T,>(p: string, b?: unknown) => (bodies.push(b), base.post<T>(p, b)),
    };
    renderApp(<Vaults />, { client, vaultStore: store });

    await user.click(screen.getByRole('button', { name: 'Renew the token for eu.example.com' }));
    expect(await screen.findByText(/Signed in as renewed/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New token for eu.example.com' }));
    const form = within(screen.getByRole('form', { name: 'New token for eu.example.com' }));
    expect(form.queryByLabelText('Vault address')).toBeNull();
    await user.type(form.getByLabelText('New token'), 'hvs.new');
    await user.click(form.getByRole('button', { name: 'Use the new token' }));
    expect(await screen.findByText(/Signed in as bob/)).toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({
      address: 'https://eu.example.com',
      token: 'hvs.new',
      roles: ['sre'],
      mountPrefix: 'k8s/',
    });
    expect((await store.list()).map((c) => c.sealed)).toEqual(['new']);
    expect(screen.queryByRole('form')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove eu.example.com' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(await store.list()).toEqual([]);
    expect(vaultStatusStore.getState().vaults.map((v) => v.id)).toEqual(['main']);
  });

  it('removes the Vault even when the session is gone, and says why renewing failed', async () => {
    const user = userEvent.setup();
    vaultStatusStore.getState().set(vault('main'));
    const client = fakeClient({
      'POST /credentials/vault/main/renew': () =>
        jsonResponse({ error: { code: 'conflict', message: 'It cannot be renewed.' } }, 409),
    });
    renderApp(<Vaults />, { client, vaultStore: store });
    await user.click(screen.getByRole('button', { name: /^Renew/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('It cannot be renewed.');
    await user.click(screen.getByRole('button', { name: /^Remove/ }));
    await waitFor(() => expect(vaultStatusStore.getState().vaults).toEqual([]));
  });
});
