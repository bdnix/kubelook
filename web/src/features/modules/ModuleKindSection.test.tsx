import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { K8sObject } from '../../state/live';
import { renderApp } from '../../test/render';
import { ModuleKindSection } from './ModuleKindSection';

const live = vi.hoisted(() => ({
  value: { status: 'live', items: [] as unknown[], error: undefined as unknown },
}));
vi.mock('../../state/useLive', () => ({ useLive: () => live.value }));

const certificate = (name: string, ready?: string, reason = ''): K8sObject => ({
  kind: 'Certificate',
  metadata: { name, namespace: 'shop' },
  spec: { secretName: `${name}-tls` },
  status: ready ? { conditions: [{ type: 'Ready', status: ready, reason }] } : {},
});

const mount = () =>
  renderApp(
    <ModuleKindSection
      cluster="c"
      kind={{
        group: 'cert-manager.io',
        version: 'v1',
        resource: 'certificates',
        kind: 'Certificate',
        namespaced: true,
      }}
    />,
  );

describe('ModuleKindSection', () => {
  beforeEach(() => {
    live.value = { status: 'live', items: [], error: undefined };
  });

  it('lists what needs attention first, and links to the objects and the whole list', () => {
    live.value.items = [
      certificate('good', 'True'),
      certificate('new'),
      certificate('bad', 'False', 'Expired'),
    ];
    mount();
    const rows = within(screen.getByRole('table', { name: 'Certificates' }))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]?.textContent)).toEqual(['bad', 'new', 'good']);
    expect(rows[0]).toHaveTextContent('Expired');
    expect(rows[0]).toHaveTextContent('bad-tls');
    expect(screen.getByRole('link', { name: 'bad' })).toHaveAttribute(
      'href',
      '/c/c/ns/shop/cert-manager.io/Certificate/bad',
    );
    expect(screen.getByRole('link', { name: 'All Certificates' })).toHaveTextContent('All 3');
  });

  it('shows ten at most', () => {
    live.value.items = Array.from({ length: 12 }, (_, i) => certificate(`c${i}`, 'True'));
    mount();
    expect(screen.getAllByRole('row')).toHaveLength(11);
    expect(screen.getByRole('link', { name: 'All Certificates' })).toHaveTextContent('All 12');
  });

  it('says when there are none, and why the list cannot be read', () => {
    const { unmount } = mount();
    expect(screen.getByText('There are none in this cluster.')).toBeInTheDocument();
    unmount();
    live.value = { status: 'error', items: [], error: { message: 'Not allowed.' } };
    mount();
    expect(screen.getByText('Not allowed.')).toBeInTheDocument();
  });
});
