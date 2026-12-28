import { describe, expect, it } from 'vitest';
import { clusterRows, rowName } from './clusterRows';
import type { ClusterEntry, Source } from './useClusters';

const entry = (id: string, name: string): ClusterEntry => ({ id, name, state: 'closed' });
const vault = (...clusters: ClusterEntry[]): Source => ({
  type: 'vault',
  label: 'Vault',
  status: 'ok',
  clusters,
});
const file = (label: string, ...clusters: ClusterEntry[]): Source => ({
  type: 'kubeconfig',
  label,
  status: 'ok',
  clusters,
});

describe('clusterRows', () => {
  it('is one list by name, whatever gives access to a cluster', () => {
    const rows = clusterRows(
      [vault(entry('v:web-10', 'web-10'), entry('v:dev', 'dev')), file('home', entry('k:home/x', 'web-2'))],
      [],
    );
    expect(rows.map(rowName)).toEqual(['dev', 'web-2', 'web-10']);
  });

  it('puts the favourites first, each cluster once', () => {
    const rows = clusterRows(
      [vault(entry('v:a', 'a'), entry('v:b', 'b'), entry('v:c', 'c'))],
      ['v:c', 'v:gone'],
    );
    expect(rows.map((r) => [r.cluster.name, r.favourite])).toEqual([
      ['c', true],
      ['a', false],
      ['b', false],
    ]);
  });

  it('tells clusters of the same name apart', () => {
    const rows = clusterRows(
      [
        vault(entry('v:prod', 'prod')),
        file('work', entry('k:work/admin', 'prod'), entry('k:work/dev', 'dev')),
        file('home', entry('k:home/me', 'prod')),
      ],
      [],
    );
    expect(rows.map(rowName)).toEqual(['dev', 'prod', 'prod (home/me)', 'prod (work/admin)']);
  });
});
