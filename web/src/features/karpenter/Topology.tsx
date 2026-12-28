import { EmptyState } from '../../components/EmptyState';
import { Select } from '../../components/Select';
import { Toolbar } from '../../components/Page';
import { useMemo, useState } from 'react';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { treemap } from './treemap';
import { groupNodes, sizeOf, type GroupBy, type SizeBy } from './usage';

const WIDTH = 720;
const HEIGHT = 360;

const GROUPS: [GroupBy, string][] = [
  ['pool', 'NodePool'],
  ['zone', 'Zone'],
  ['instanceType', 'Instance type'],
  ['nodeClass', 'Node class'],
];
const SIZES: [SizeBy, string][] = [
  ['cpu', 'CPU'],
  ['memory', 'Memory'],
  ['pods', 'Pods'],
  ['equal', 'Equal'],
];

/** The Karpenter nodes as a treemap: grouped by pool, zone, instance type or node class, sized by CPU, memory, pods or equally. */
export function Topology({ nodes }: { nodes: K8sObject[] }) {
  const [by, setBy] = useState<GroupBy>('pool');
  const [size, setSize] = useState<SizeBy>('cpu');
  const karpenter = useMemo(
    () =>
      nodes.filter(
        (n) => 'karpenter.sh/nodepool' in ((n.metadata as { labels?: object } | undefined)?.labels ?? {}),
      ),
    [nodes],
  );
  const layout = useMemo(() => {
    const groups = groupNodes(karpenter, by);
    const outer = treemap(
      [...groups.entries()].map(([id, list]) => ({
        id,
        value: list.reduce((s, n) => s + sizeOf(n, size), 0),
      })),
      WIDTH,
      HEIGHT,
    );
    return outer.map((g) => ({
      group: g,
      cells: treemap(
        (groups.get(g.id) ?? []).map((n) => ({ id: getString(n, 'metadata.name'), value: sizeOf(n, size) })),
        g.w,
        g.h,
      ),
    }));
  }, [karpenter, by, size]);
  if (karpenter.length === 0) return <EmptyState title="There are no nodes to show." />;
  return (
    <div className="kl-stack">
      <Toolbar>
        <Select
          label="Group by"
          value={by}
          onChange={(v) => setBy(v as GroupBy)}
          options={GROUPS.map(([value, label]) => ({ value, label }))}
        />
        <Select
          label="Size by"
          value={size}
          onChange={(v) => setSize(v as SizeBy)}
          options={SIZES.map(([value, label]) => ({ value, label }))}
        />
      </Toolbar>
      <svg role="img" aria-label="Node topology" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width="100%">
        {layout.map(({ group, cells }) => (
          <g key={group.id} transform={`translate(${group.x} ${group.y})`}>
            {cells.map((c) => (
              <g key={c.id}>
                <rect
                  data-node={c.id}
                  x={c.x}
                  y={c.y}
                  width={c.w}
                  height={c.h}
                  fill="var(--mantine-primary-color-light)"
                  stroke="var(--mantine-primary-color-filled)"
                >
                  <title>{c.id}</title>
                </rect>
                {c.w > 80 && c.h > 40 && (
                  <text x={c.x + 8} y={c.y + 36} fontSize={11} fill="var(--mantine-color-dimmed)">
                    {c.id}
                  </text>
                )}
              </g>
            ))}
            <text x={8} y={18} fontSize={13} fontWeight={600} fill="currentColor">
              {group.id}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
