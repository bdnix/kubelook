import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { clusterRoleStore } from '../../state/clusterRole';
import { renderApp } from '../../test/render';
import { ClusterList } from './ClusterList';
import type { Source } from './useClusters';

const sources: Source[] = [
  {
    type: 'vault',
    label: 'Vault',
    status: 'ok',
    clusters: [
      { id: 'v:prod', name: 'prod', roles: ['admin'], state: 'open' },
      { id: 'v:dev', name: 'dev', roles: ['admin', 'viewer'], state: 'closed' },
    ],
  },
  {
    type: 'kubeconfig',
    label: 'homelab',
    status: 'ok',
    clusters: [{ id: 'k:homelab/pi', name: 'pi', state: 'disconnected' }],
  },
];
const names = (table: HTMLElement) =>
  within(table)
    .getAllByRole('rowheader')
    .map((h) => h.textContent);

describe('ClusterList', () => {
  beforeEach(() => clusterRoleStore.setState({ chosen: {} }));

  it('lists the favourites, then the clusters of each source, each with a way to open it', () => {
    renderApp(<ClusterList sources={sources} favourites={['v:dev']} />);
    expect(names(screen.getByRole('table', { name: 'Favourites' }))).toEqual(['dev']);
    expect(names(screen.getByRole('table', { name: 'Vault' }))).toEqual(['prod']);
    expect(names(screen.getByRole('table', { name: 'homelab' }))).toEqual(['pi']);
    expect(screen.getByRole('link', { name: 'Open pi' })).toHaveAttribute('href', '/c/k%3Ahomelab%2Fpi');
  });

  it('says how each cluster is connected and which role it opens with', () => {
    clusterRoleStore.getState().choose('v:dev', 'viewer');
    renderApp(<ClusterList sources={sources} favourites={[]} />);
    expect(screen.getByRole('row', { name: /^prod/ })).toHaveTextContent('prodConnectedadmin');
    expect(screen.getByRole('row', { name: /^dev/ })).toHaveTextContent('devNot openedviewer');
    expect(screen.getByRole('row', { name: /^pi/ })).toHaveTextContent('piDisconnected');
  });

  it('does not offer to open a closed Vault cluster while Vault is unreachable', () => {
    renderApp(<ClusterList sources={sources} favourites={[]} vaultUnreachable />);
    expect(screen.queryByRole('link', { name: 'Open dev' })).toBeNull();
    expect(screen.getByRole('row', { name: /^dev/ })).toHaveTextContent('Vault is unreachable');
    expect(screen.getByRole('link', { name: 'Open prod' })).toBeInTheDocument();
  });
});
