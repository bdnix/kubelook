import 'fake-indexeddb/auto';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearToasts, Toasts } from '../../components/Toasts';
import { fakeClient, jsonResponse, renderApp } from '../../test/render';
import { AddCredentials } from './AddCredentials';
import { openVaultStore } from './vaultStore';

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  clearToasts();
});

describe('AddCredentials', () => {
  const both = (routes = {}) =>
    renderApp(
      <>
        <AddCredentials features={{ vault: true, kubeconfig: true }} />
        <Toasts />
      </>,
      { vaultStore: openVaultStore('u1'), client: fakeClient(routes) },
    );
  const fields = () => screen.queryAllByLabelText(/./, { selector: 'input, textarea' });

  it('asks for the type first, then only for what that type needs', async () => {
    both();
    expect(screen.getByRole('heading', { name: 'Which type of credentials?' })).toBeInTheDocument();
    expect(fields()).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Vault token' }));
    expect(fields()).toEqual([screen.getByLabelText('Vault token')]);
    expect(screen.getByLabelText('Vault token')).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Choose another type' }));
    expect(fields()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Vault token' })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Kubeconfig' }));
    expect(screen.queryByLabelText('Vault token')).toBeNull();
    expect(fields()).toEqual(['Kubeconfig file', 'Label', 'Kubeconfig'].map((l) => screen.getByLabelText(l)));
    expect(screen.getByLabelText('Kubeconfig file')).toHaveFocus();
  });

  it('says that the credentials were added, and asks for the type again', async () => {
    both({ 'POST /credentials/kubeconfig': () => jsonResponse({ sealed: 's' }) });
    await userEvent.click(screen.getByRole('button', { name: 'Kubeconfig' }));
    await userEvent.type(screen.getByLabelText('Label'), 'work');
    await userEvent.type(screen.getByLabelText('Kubeconfig'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Add kubeconfig' }));
    expect(await screen.findByText('Added the kubeconfig')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Which type of credentials?' })).toBeInTheDocument();
  });

  it('stays on the form when the server refuses', async () => {
    both({
      'POST /credentials/vault': () =>
        jsonResponse({ error: { code: 'bad_request', message: 'No such token.' } }, 400),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Vault token' }));
    await userEvent.type(screen.getByLabelText('Vault token'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Add Vault token' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Vault token')).toBeInTheDocument();
  });

  it('does not ask when only kubeconfigs are accepted', () => {
    renderApp(<AddCredentials features={{ vault: false, kubeconfig: true }} />, {
      vaultStore: openVaultStore('u1'),
    });
    expect(screen.queryByLabelText('Vault token')).toBeNull();
    expect(screen.getByLabelText('Kubeconfig')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose another type' })).toBeNull();
  });

  it('does not ask when only Vault is accepted', () => {
    renderApp(<AddCredentials features={{ vault: true, kubeconfig: false }} />, {
      vaultStore: openVaultStore('u1'),
    });
    expect(screen.getByLabelText('Vault token')).toBeInTheDocument();
    expect(screen.queryByLabelText('Kubeconfig')).toBeNull();
  });

  it('explains when neither is available', () => {
    renderApp(<AddCredentials features={{ vault: false, kubeconfig: false }} />, {
      vaultStore: openVaultStore('u1'),
    });
    expect(screen.getByText('This server accepts no credentials. Ask an administrator.')).toBeInTheDocument();
  });
});
