import { EmptyState } from '../../components/EmptyState';
import { Field } from '../../components/Field';
import { Select } from '../../components/Select';
import { StatusBadge } from '../../components/StatusBadge';
import { Cards, Facts, Section, Stats } from '../../components/Page';
import { useMemo, useState } from 'react';
import { conditionStatus } from '../../kinds/columns';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { groupKey, overlayMatches, poolUsage, type Bar } from './usage';

const POOL = 'karpenter.sh/nodepool';

const labelsOf = (o: K8sObject): Record<string, string> =>
  (o.metadata as { labels?: Record<string, string> } | undefined)?.labels ?? {};
const managed = (n: K8sObject) => POOL in labelsOf(n);
const nodeReady = (n: K8sObject) => conditionStatus('Ready')(n) === 'True';

function Usage({ label, bar, format }: { label: string; bar: Bar; format: (n: number) => string }) {
  const max = bar.limit ?? Math.max(bar.used, 1);
  return (
    <p className="kl-row">
      <span className="kl-grow">{`${label}: ${format(bar.used)}${bar.limit !== undefined ? ` of ${format(bar.limit)}` : ' (no limit)'} `}</span>
      <progress
        role="progressbar"
        aria-label={label}
        aria-valuenow={bar.used}
        aria-valuemin={0}
        aria-valuemax={max}
        value={bar.used}
        max={max}
      />
    </p>
  );
}

const READINESS = [
  { value: '', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'notReady', label: 'Not ready' },
];

const cores = (n: number) => `${Math.round(n * 100) / 100} cores`;
const gib = (n: number) => `${Math.round((n / 1024 ** 3) * 10) / 10} GiB`;

export interface OverviewProps {
  cluster: string;
  nodes: K8sObject[];
  pools: K8sObject[];
  claims: K8sObject[];
  overlays: K8sObject[];
  events: K8sObject[];
  now: number;
}

function PoolCard({ pool, nodes, overlays }: { pool: K8sObject; nodes: K8sObject[]; overlays: K8sObject[] }) {
  const name = getString(pool, 'metadata.name');
  const usage = poolUsage(pool, nodes);
  const types = [
    ...new Set(nodes.map((n) => groupKey(n, 'instanceType')).filter((t) => t !== 'none')),
  ].sort();
  const isReady = conditionStatus('Ready')(pool) === 'True';
  const applies = overlays.filter((o) => overlayMatches(o, nodes));
  const rejected = applies.filter((o) => conditionStatus('Ready')(o) === 'False');
  const accepted = applies.filter((o) => conditionStatus('Ready')(o) !== 'False');
  return (
    <Section
      card
      title={name}
      label={`NodePool ${name}`}
      level={3}
      actions={
        <StatusBadge status={{ text: isReady ? 'ready' : 'not ready', severity: isReady ? 'ok' : 'error' }} />
      }
    >
      <Facts
        items={[
          ['NodeClass', getString(pool, 'spec.template.spec.nodeClassRef.name')],
          ['Nodes', nodes.length],
          ['Instance types', types.join(', ') || 'none'],
          ['Expire after', getString(pool, 'spec.template.spec.expireAfter') || 'never'],
        ]}
      />
      <Usage label="CPU" bar={usage.cpu} format={cores} />
      <Usage label="Memory" bar={usage.memory} format={gib} />
      {(accepted.length > 0 || rejected.length > 0) && (
        <>
          <h4 className="kl-stat-label" style={{ margin: 0 }}>
            NodeOverlays
          </h4>
          <ul className="kl-rows">
            {accepted.map((o) => (
              <li key={getString(o, 'metadata.name')}>{getString(o, 'metadata.name')}</li>
            ))}
            {rejected.map((o) => {
              const message =
                (
                  (o.status as { conditions?: { type: string; message?: string }[] } | undefined)
                    ?.conditions ?? []
                ).find((c) => c.type === 'Ready')?.message ?? '';
              return (
                <li
                  key={getString(o, 'metadata.name')}
                >{`${getString(o, 'metadata.name')} (rejected${message ? `: ${message}` : ''})`}</li>
              );
            })}
          </ul>
        </>
      )}
    </Section>
  );
}

/** Totals and a card for each NodePool, with filters. */
export function KarpenterOverview({ nodes, pools, claims, overlays }: OverviewProps) {
  const [name, setName] = useState('');
  const [instanceType, setInstanceType] = useState('');
  const [poolStatus, setPoolStatus] = useState('');
  const [nodeStatus, setNodeStatus] = useState('');
  const poolNodes = useMemo(() => {
    const m = new Map<string, K8sObject[]>();
    for (const n of nodes)
      if (managed(n)) m.set(groupKey(n, 'pool'), [...(m.get(groupKey(n, 'pool')) ?? []), n]);
    return m;
  }, [nodes]);
  const managedCount = [...poolNodes.values()].reduce((s, l) => s + l.length, 0);
  const readyPools = pools.filter((p) => conditionStatus('Ready')(p) === 'True').length;
  const unbound = claims.filter((c) => getString(c, 'status.nodeName') === '').length;
  const shown = pools.filter((p) => {
    const pn = getString(p, 'metadata.name');
    const mine = poolNodes.get(pn) ?? [];
    if (name && !pn.toLowerCase().includes(name.toLowerCase())) return false;
    if (poolStatus === 'ready' && conditionStatus('Ready')(p) !== 'True') return false;
    if (poolStatus === 'notReady' && conditionStatus('Ready')(p) === 'True') return false;
    if (
      instanceType &&
      !mine.some((n) => groupKey(n, 'instanceType').toLowerCase().includes(instanceType.toLowerCase()))
    )
      return false;
    if (nodeStatus === 'ready' && !mine.some(nodeReady)) return false;
    if (nodeStatus === 'notReady' && !mine.some((n) => !nodeReady(n))) return false;
    return true;
  });
  return (
    <div className="kl-stack">
      <Section card title="Totals">
        <Stats
          items={[
            { label: 'Nodes', value: nodes.length },
            { label: 'Managed by Karpenter', value: managedCount },
            { label: 'Other nodes', value: nodes.length - managedCount },
            {
              label: 'NodePools ready',
              value: `${readyPools} of ${pools.length}`,
              tone: readyPools < pools.length ? 'warning' : undefined,
            },
            {
              label: 'NodeClaims without a node',
              value: unbound,
              tone: unbound > 0 ? 'warning' : undefined,
            },
          ]}
        />
      </Section>
      <div role="search" aria-label="Filters" className="kl-toolbar">
        <Field label="Filter by name" value={name} onChange={(e) => setName(e.target.value)} />
        <Field
          label="Filter by instance type"
          value={instanceType}
          onChange={(e) => setInstanceType(e.target.value)}
        />
        <Select label="Pool status" value={poolStatus} onChange={setPoolStatus} options={READINESS} />
        <Select label="Node status" value={nodeStatus} onChange={setNodeStatus} options={READINESS} />
      </div>
      {pools.length === 0 ? (
        <EmptyState title="There are no NodePools." />
      ) : (
        <Cards>
          {shown.map((p) => (
            <PoolCard
              key={getString(p, 'metadata.name')}
              pool={p}
              nodes={poolNodes.get(getString(p, 'metadata.name')) ?? []}
              overlays={overlays}
            />
          ))}
        </Cards>
      )}
    </div>
  );
}
