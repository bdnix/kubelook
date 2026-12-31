import { render } from '../../test/render';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Legend, mapNodes, type MapNode } from './legend';

const node = (over: Partial<MapNode>): MapNode => ({
  id: 'x',
  group: '',
  kind: 'Pod',
  namespace: 'ns',
  name: 'p',
  ...over,
});

describe('mapNodes', () => {
  it('turns the nodes of the server into graph nodes with their facts', () => {
    const [n] = mapNodes([node({ kind: 'Pod', status: 'Failed', namespace: 'shop', name: 'web-1' })]);
    expect(n).toMatchObject({ id: 'x', kind: 'Pod', name: 'web-1', status: 'error', statusText: 'failed' });
    expect(n?.facts).toEqual(['Namespace shop', 'Phase Failed']);
    expect(mapNodes([node({ kind: 'Service', status: undefined, namespace: '' })])[0]?.facts).toEqual([]);
  });

  it('gives a pod the status of its phase, and other kinds none', () => {
    const status = (over: Partial<MapNode>) => {
      const [n] = mapNodes([node(over)]);
      return [n?.status, n?.statusText];
    };
    expect(status({ status: 'Running' })).toEqual(['ok', 'running']);
    expect(status({ status: 'Succeeded' })).toEqual(['ok', 'succeeded']);
    expect(status({ status: 'Pending' })).toEqual(['warning', 'pending']);
    expect(status({ status: 'Else' })).toEqual(['unknown', 'unknown']);
    expect(status({ kind: 'Service', status: undefined })).toEqual(['unknown', '']);
  });
});

describe('Legend', () => {
  it('names every kind and what the dots of the pods mean', () => {
    render(<Legend />);
    const legend = within(screen.getByRole('region', { name: 'Legend' }));
    for (const text of ['Deployment', 'Service', 'Ingress', 'ConfigMap', 'Secret', 'HelmRelease'])
      expect(legend.getByText(text)).toBeInTheDocument();
    for (const text of ['Pod running', 'Pod pending', 'Pod failed'])
      expect(legend.getByText(text)).toBeInTheDocument();
  });

  it('names the kinds few clusters have only when the map shows one', () => {
    const { rerender } = render(<Legend nodes={[{ kind: 'Service' }]} />);
    expect(screen.queryByText('VirtualService')).toBeNull();
    rerender(<Legend nodes={[{ kind: 'VirtualService' }, { kind: 'Gateway' }]} />);
    expect(screen.getByText('VirtualService')).toBeInTheDocument();
    expect(screen.getByText('Gateway')).toBeInTheDocument();
    expect(screen.queryByText('GRPCRoute')).toBeNull();
  });
});
