import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
describe('ClusterList', () => {
  it('is one table of clusters, favourites first, each with a way to open it', () => {
    renderApp(<ClusterList sources={sources} favourites={['v:prod']} />);
    const table = within(screen.getByRole('table', { name: 'Clusters' }));
    expect(table.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['prod', 'dev', 'pi']);
    expect(within(table.getByRole('rowheader', { name: /prod/ })).getByRole('img')).toHaveAccessibleName(
      'Favourite',
    );
    expect(table.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Open pi' })).toHaveAttribute('href', '/c/k%3Ahomelab%2Fpi');
  });

  it('says how each cluster is connected, and nothing about how the user gets in', () => {
    renderApp(<ClusterList sources={sources} favourites={[]} />);
    expect(screen.getByRole('row', { name: /^prod/ })).toHaveTextContent('prodConnected');
    expect(screen.getByRole('row', { name: /^dev/ })).toHaveTextContent('devNot opened');
    expect(screen.getByRole('row', { name: /^pi/ })).toHaveTextContent('piDisconnected');
    expect(screen.queryByText(/Vault|homelab|admin/)).toBeNull();
  });

  it('tells clusters of the same name apart', () => {
    const twin: Source = {
      type: 'kubeconfig',
      label: 'work',
      status: 'ok',
      clusters: [{ id: 'k:work/me', name: 'prod', state: 'closed' }],
    };
    renderApp(<ClusterList sources={[...sources, twin]} favourites={[]} />);
    expect(screen.getByRole('link', { name: 'Open prod' })).toHaveAttribute('href', '/c/v%3Aprod');
    expect(screen.getByRole('link', { name: 'Open prod (work/me)' })).toHaveAttribute(
      'href',
      '/c/k%3Awork%2Fme',
    );
  });

  it('says so when the credentials give access to no cluster', () => {
    renderApp(
      <ClusterList
        sources={[{ type: 'vault', label: 'Vault', status: 'ok', clusters: [] }]}
        favourites={[]}
      />,
    );
    expect(screen.getByText('Your credentials give access to no cluster.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  });

  it('does not offer to open a closed Vault cluster while Vault is unreachable', () => {
    renderApp(
      <ClusterList
        sources={sources.map((x) => (x.type === 'vault' ? { ...x, status: 'unreachable' as const } : x))}
        favourites={[]}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Open dev' })).toBeNull();
    expect(screen.getByRole('row', { name: /^dev/ })).toHaveTextContent('Vault is unreachable');
    expect(screen.getByRole('link', { name: 'Open prod' })).toBeInTheDocument();
  });
});
