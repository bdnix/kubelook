import 'fake-indexeddb/auto';
import { QueryClient } from '@tanstack/react-query';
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
  const both = (routes = {}) => {
    // the app has read `me` before it shows the form
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    queryClient.setQueryData(['me'], {
      vault: { address: 'https://vault.example.com', allowedAddresses: [] },
    });
    return renderApp(
      <>
        <AddCredentials kubeconfig />
        <Toasts />
      </>,
      {
        vaultStore: openVaultStore('u1'),
        client: fakeClient(routes),
        queryClient,
      },
    );
  };
  const fields = () => screen.queryAllByLabelText(/./, { selector: 'input, textarea' });

  it('asks for the type first, then only for what that type needs', async () => {
    both();
    expect(screen.getByRole('heading', { name: 'Which type of credentials?' })).toBeInTheDocument();
    expect(fields()).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Vault token' }));
    expect(fields().slice(0, 2)).toEqual(
      ['Vault address', 'Vault token'].map((l) => screen.getByLabelText(l)),
    );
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

  it('does not ask when only Vault is accepted', () => {
    renderApp(<AddCredentials kubeconfig={false} />, {
      vaultStore: openVaultStore('u1'),
    });
    expect(screen.getByLabelText('Vault token')).toBeInTheDocument();
    expect(screen.queryByLabelText('Kubeconfig')).toBeNull();
  });
});
