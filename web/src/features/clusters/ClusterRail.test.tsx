import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { clusterRoleStore } from '../../state/clusterRole';
import { layoutStore, LAYOUT_DEFAULTS } from '../../state/layout';
import { renderApp } from '../../test/render';
import { ClusterRail } from './ClusterRail';
import type { Source } from './useClusters';

const sources: Source[] = [
  {
    type: 'vault',
    label: 'Vault',
    status: 'ok',
    clusters: [
      { id: 'v:a', name: 'a', roles: ['devops-role'], state: 'open' },
      { id: 'v:b', name: 'b', roles: ['devops-role', 'platform-hub-role'], state: 'closed' },
    ],
  },
  {
    type: 'kubeconfig',
    label: 'prod',
    status: 'ok',
    clusters: [
      { id: 'k:prod/ctx1', name: 'ctx1', state: 'closed', server: 'https://one.example' },
      { id: 'k:prod/ctx2', name: 'ctx2', state: 'disconnected' },
    ],
  },
];

function Location() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

describe('ClusterRail', () => {
  beforeEach(() => {
    clusterRoleStore.setState({ chosen: {} });
    layoutStore.setState(LAYOUT_DEFAULTS);
  });

  it('groups clusters by source under the headings "Vault" and each kubeconfig label', () => {
    renderApp(<ClusterRail sources={sources} favourites={[]} />);
    expect(screen.getByRole('heading', { name: 'Vault' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'prod' })).toBeInTheDocument();
    const vault = screen.getByRole('group', { name: 'Vault' });
    expect(
      within(vault)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['a', 'b']);
  });

  it('labels each status dot for assistive technology', () => {
    renderApp(<ClusterRail sources={sources} favourites={[]} />);
    const row = (name: string) => screen.getByRole('link', { name }).closest('li') as HTMLElement;
    expect(within(row('a')).getByRole('img', { name: 'connected' })).toBeInTheDocument();
    expect(within(row('b')).getByRole('img', { name: 'not opened' })).toBeInTheDocument();
    expect(within(row('ctx2')).getByRole('img', { name: 'disconnected' })).toBeInTheDocument();
  });

  it('pins favourites on top, once', () => {
    renderApp(<ClusterRail sources={sources} favourites={['k:prod/ctx2', 'v:gone']} />);
    const headings = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(headings).toEqual(['Favourites', 'Vault', 'prod']);
    expect(
      within(screen.getByRole('group', { name: 'Favourites' }))
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(['ctx2']);
    expect(screen.getAllByRole('link', { name: 'ctx2' })).toHaveLength(1);
  });

  it('has no favourites group when none of them is in the list', () => {
    renderApp(<ClusterRail sources={sources} favourites={['v:gone']} />);
    expect(screen.queryByRole('heading', { name: 'Favourites' })).toBeNull();
  });

  it('navigates to the percent-encoded cluster path on click', async () => {
    const user = userEvent.setup();
    renderApp(
      <>
        <ClusterRail sources={sources} favourites={[]} />
        <Routes>
          <Route path="*" element={<Location />} />
        </Routes>
      </>,
    );
    await user.click(screen.getByRole('link', { name: 'ctx1' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/c/k%3Aprod%2Fctx1');
  });

  it('shows a role picker only for a Vault cluster with more than one role', async () => {
    const user = userEvent.setup();
    renderApp(<ClusterRail sources={sources} favourites={[]} />);
    expect(screen.queryByLabelText('Role for a')).toBeNull();
    const picker = screen.getByLabelText('Role for b');
    expect(picker).toHaveValue('devops-role');
    await user.selectOptions(picker, 'platform-hub-role');
    expect(picker).toHaveValue('platform-hub-role');
    expect(clusterRoleStore.getState().chosen).toEqual({ 'v:b': 'platform-hub-role' });
  });

  it('honours a selected role the server reports', () => {
    const withRole: Source[] = [
      {
        type: 'vault',
        label: 'Vault',
        status: 'ok',
        clusters: [{ id: 'v:b', name: 'b', roles: ['x', 'y'], selectedRole: 'y', state: 'closed' }],
      },
    ];
    renderApp(<ClusterRail sources={withRole} favourites={[]} />);
    expect(screen.getByLabelText('Role for b')).toHaveValue('y');
  });

  it('shows the role an open cluster was opened with, and does not offer to change it', () => {
    clusterRoleStore.getState().choose('v:b', 'x');
    const open: Source[] = [
      {
        type: 'vault',
        label: 'Vault',
        status: 'ok',
        clusters: [{ id: 'v:b', name: 'b', roles: ['x', 'y'], selectedRole: 'y', state: 'open' }],
      },
    ];
    renderApp(<ClusterRail sources={open} favourites={[]} />);
    const picker = screen.getByLabelText('Role for b');
    expect(picker).toHaveValue('y');
    expect(picker).toBeDisabled();
    expect(picker).toHaveAttribute('title', 'The role is chosen when the cluster is opened.');
  });

  it('disables opening closed Vault clusters while Vault is unreachable, with the reason', () => {
    renderApp(<ClusterRail sources={sources} favourites={[]} vaultUnreachable />);
    const vault = screen.getByRole('group', { name: 'Vault' });
    const closed = within(vault).getByRole('button', { name: /^Open b\./ });
    expect(closed).toBeDisabled();
    expect(closed).toHaveAttribute('title', expect.stringContaining("new Vault clusters can't be opened"));
    expect(within(vault).queryByRole('link', { name: 'b' })).toBeNull();
    // open clusters and kubeconfig clusters are unaffected
    expect(within(vault).getByRole('link', { name: 'a' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ctx1' })).toBeInTheDocument();
  });

  it('marks the cluster in view', () => {
    renderApp(<ClusterRail sources={sources} favourites={[]} />, { route: '/c/k%3Aprod%2Fctx1/core/Pod' });
    expect(screen.getByRole('link', { name: 'ctx1' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('link', { name: 'a' })).not.toHaveAttribute('aria-current');
  });

  it('collapses to initials that keep their names, groups and status', async () => {
    const named: Source[] = [
      {
        type: 'vault',
        label: 'Vault',
        status: 'ok',
        clusters: [
          { id: 'v:prod', name: 'prod', roles: ['x', 'y'], state: 'open' },
          { id: 'v:edge-eu', name: 'edge-eu', state: 'closed' },
        ],
      },
    ];
    renderApp(<ClusterRail sources={named} favourites={[]} onToggleFavourite={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the cluster list' }));
    const vault = within(screen.getByRole('group', { name: 'Vault' }));
    expect(vault.getByRole('link', { name: 'prod' })).toHaveTextContent('PR');
    expect(vault.getByRole('link', { name: 'edge-eu' })).toHaveTextContent('EE');
    expect(vault.getByRole('img', { name: 'connected' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Role for prod')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add prod to favourites' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Expand the cluster list' }));
    expect(screen.getByLabelText('Role for prod')).toBeInTheDocument();
  });

  it('says so when there are no clusters', () => {
    renderApp(<ClusterRail sources={[]} favourites={[]} />);
    expect(screen.getByText('No clusters yet.')).toBeInTheDocument();
  });

  it('renders cluster-supplied names as text, never as markup', () => {
    const evil: Source[] = [
      {
        type: 'kubeconfig',
        label: '<i>x</i>',
        status: 'ok',
        clusters: [{ id: 'k:l/c', name: '<b>c</b>', state: 'closed' }],
      },
    ];
    renderApp(<ClusterRail sources={evil} favourites={[]} />);
    expect(screen.getByRole('link', { name: '<b>c</b>' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '<i>x</i>' })).toBeInTheDocument();
  });
});
