import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../../api/client';
import { jsonResponse, renderApp } from '../../test/render';
import { ModulePage } from './ModulePage';

const modules = [
  {
    name: 'keda',
    active: true,
    kinds: [
      {
        group: 'keda.sh',
        version: 'v1alpha1',
        resource: 'scaledobjects',
        kind: 'ScaledObject',
        namespaced: true,
      },
    ],
  },
  { name: 'trivy', active: false, reason: 'not_served', kinds: [] },
];

function mount(name: string, served: unknown[] = modules) {
  renderApp(
    <Routes>
      <Route path="/c/:cluster/modules/:name" element={<ModulePage cluster="c" />} />
    </Routes>,
    {
      route: `/c/c/modules/${name}`,
      client: createClient({ fetch: vi.fn(() => Promise.resolve(jsonResponse({ modules: served }))) }),
    },
  );
}

describe('ModulePage', () => {
  it('shows the module and links to the lists of its kinds', async () => {
    mount('keda');
    expect(await screen.findByRole('heading', { name: 'KEDA' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All ScaledObjects' })).toHaveAttribute(
      'href',
      '/c/c/keda.sh/ScaledObject',
    );
  });

  it('says so when the cluster does not have the module', async () => {
    mount('trivy');
    expect(await screen.findByText('This cluster does not have this module.')).toBeInTheDocument();
  });

  it('says so for a name that is no module', async () => {
    mount('nope');
    expect(await screen.findByText('This cluster does not have this module.')).toBeInTheDocument();
  });

  it.each([
    ['karpenter', 'Karpenter', 'karpenter.sh', 'NodePool'],
    ['trivy', 'Trivy Operator', 'aquasecurity.github.io', 'VulnerabilityReport'],
    ['permissions', 'Permissions and policy', 'constraints.gatekeeper.sh', 'K8sRequiredLabels'],
  ])(
    '%s has views of its own, and links to the lists of its kinds under them',
    async (name, title, group, kind) => {
      const resource = `${kind.toLowerCase()}s`;
      const kinds = [{ group, version: 'v1', resource, kind, namespaced: true }];
      mount(name, [{ name, active: true, kinds }]);
      expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      const lists = within(screen.getByRole('region', { name: 'Lists' }));
      expect(lists.getByRole('link', { name: kind })).toHaveAttribute('href', `/c/c/${group}/${kind}`);
    },
  );
});
