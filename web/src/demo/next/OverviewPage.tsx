import { SegmentedControl } from '@mantine/core';
import {
  IconActivity,
  IconAlertTriangle,
  IconBox,
  IconChartDonut,
  IconCpu,
  IconDeviceSdCard,
  IconGitBranch,
  IconHeartbeat,
  IconLockAccess,
  IconPackage,
  IconPlugConnected,
  IconServer,
  IconStack2,
} from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useDiscovery } from '../../api/discovery';
import { PageHeader } from '../../components/Page';
import { conditionStatus } from '../../kinds/columns';
import { getKind } from '../../kinds/registry';
import type { Severity } from '../../kinds/types';
import { formatAge } from '../../lib/age';
import { useNow } from '../../lib/clock';
import { get, getNumber, getString } from '../../lib/path';
import { clusterPath, resourcePath } from '../../lib/paths';
import { parseQuantity } from '../../lib/quantity';
import type { K8sObject } from '../../state/live';
import { useKindItems } from '../../features/details/useDetails';
import { useReleases } from '../../features/helm/api';
import { cpuText, memoryText } from '../../features/metrics/columns';
import { useNodeMetrics, usePodMetrics } from '../../features/metrics/useMetrics';
import { useModules } from '../../features/modules/useModules';
import { failedFlux, failedHelm, failingPods, nodeHealth, pendingPods } from '../../features/overview/triage';
import { useVaultSecretHealth } from '../../features/vaultsecrets/useVaultSecretHealth';
import { cores, UsageChart } from './MetricsPanel';
import { Badge, KindBadge, Meter, Panel, Pill, podParts, Ring, Tile, Tiles, toneColour } from './parts';
import { slot } from './TimeSeries';
import { useSeries } from './useSeries';
import { WarningColumns } from './WarningColumns';

const RANGES = [
  { value: '60', label: '1 h' },
  { value: '360', label: '6 h' },
  { value: '1440', label: '24 h' },
];

interface Trouble {
  key: string;
  kind: string;
  name: string;
  namespace: string;
  count: number;
  reason: string;
  severity: Severity;
  message: string;
  since: string;
  to: string;
}

const appOf = (p: K8sObject) =>
  (get(p, 'metadata.labels') as Record<string, string> | undefined)?.['app.kubernetes.io/name'];

/** What is wrong, one row per workload and reason: ten crashing pods of a Deployment are one problem. */
function troubles(cluster: string, pods: K8sObject[], nodes: K8sObject[], events: K8sObject[]): Trouble[] {
  const rows = new Map<string, Trouble>();
  const find = (r: { name: string; namespace: string }) =>
    pods.find(
      (p) => getString(p, 'metadata.name') === r.name && getString(p, 'metadata.namespace') === r.namespace,
    );
  const add = (
    r: { name: string; namespace: string },
    reason: string,
    severity: Severity,
    message: string,
  ) => {
    const pod = find(r);
    const app = (pod && appOf(pod)) ?? r.name;
    const key = `${r.namespace}/${app}/${reason}`;
    const known = rows.get(key);
    if (known) known.count++;
    else
      rows.set(key, {
        key,
        kind: 'Pod',
        name: app,
        namespace: r.namespace,
        count: 1,
        reason,
        severity,
        message,
        since: getString(pod, 'metadata.creationTimestamp'),
        to: resourcePath({ cluster, namespace: r.namespace, group: '', kind: 'Pod', name: r.name }),
      });
  };
  for (const n of nodes)
    if (conditionStatus('Ready')(n) !== 'True') {
      const name = getString(n, 'metadata.name');
      const c = (get(n, 'status.conditions') as unknown[]).find((x) => getString(x, 'type') === 'Ready');
      rows.set(name, {
        key: name,
        kind: 'Node',
        name,
        namespace: '',
        count: 1,
        reason: 'Not ready',
        severity: 'error',
        message: getString(c, 'message'),
        since: '',
        to: resourcePath({ cluster, group: '', kind: 'Node', name }),
      });
    }
  const failing = failingPods(pods);
  for (const p of failing) {
    const waiting = (get(find(p), 'status.containerStatuses') as unknown[] | undefined)?.find(
      (c) => getString(c, 'state.waiting.reason') !== '',
    );
    add(p, p.reason, 'error', getString(waiting, 'state.waiting.message'));
  }
  for (const p of pendingPods(pods, events))
    if (!failing.some((f) => f.name === p.name && f.namespace === p.namespace))
      add(p, 'Pending', 'warning', p.message);
  return [...rows.values()];
}

/** The landing page of a cluster: its size and load, what is wrong, how it got there, and what runs on top. */
export function OverviewPage({ cluster }: { cluster: string }) {
  const now = useNow(60_000);
  const [minutes, setMinutes] = useState('60');
  const base = clusterPath(cluster);
  const discovery = useDiscovery(cluster);
  const modules = useModules(cluster);
  const active = (name: string) => modules?.some((m) => m.name === name && m.active) ?? false;
  const useList = (group: string, kind: string, on = true) => useKindItems(cluster, group, kind, '', on);
  const pods = useList('', 'Pod');
  const nodes = useList('', 'Node');
  const events = useList('events.k8s.io', 'Event');
  const workloads = [
    useList('apps', 'Deployment'),
    useList('apps', 'StatefulSet'),
    useList('apps', 'DaemonSet'),
  ].flat();
  const flux = [
    useList('kustomize.toolkit.fluxcd.io', 'Kustomization', active('flux')),
    useList('helm.toolkit.fluxcd.io', 'HelmRelease', active('flux')),
  ].flat();
  const pools = useList('karpenter.sh', 'NodePool', active('karpenter'));
  const vault = useVaultSecretHealth(cluster, active('vaultSecrets'));
  const helm = useReleases(cluster).data;
  const nodeUse = useNodeMetrics(cluster);
  const podUse = usePodMetrics(cluster, '');
  const range = { minutes: Number(minutes) };
  const cpu = useSeries(cluster, 'cpu', 'node', range);
  const memory = useSeries(cluster, 'memory', 'node', range);

  const health = nodeHealth(nodes);
  const states = podParts(pods);
  const wrong = troubles(cluster, pods, nodes, events);
  const failing = (states[2]?.value ?? 0) + (states[1]?.value ?? 0);
  const whole = (path: string) => nodes.reduce((s, n) => s + (parseQuantity(getString(n, path)) || 0), 0);
  const total = { cpu: whole('status.allocatable.cpu'), memory: whole('status.allocatable.memory') };
  const used = [...nodeUse.byKey.values()].reduce(
    (s, u) => ({ cpu: s.cpu + u.cpuMillicores / 1000, memory: s.memory + u.memoryBytes }),
    { cpu: 0, memory: 0 },
  );
  const trend = (a: typeof cpu) =>
    a?.available
      ? a.series[0]?.points.map((_, i) => a.series.reduce((s, l) => s + (l.points[i]?.[1] ?? 0), 0))
      : undefined;
  const percent = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const sick = workloads.filter((w) => {
    const s = getKind('apps', String(w.kind)).status?.(w);
    return s !== undefined && s.severity !== 'ok';
  });
  const warnings = events.filter((e) => getString(e, 'type') === 'Warning');
  const spaces = new Set(pods.map((p) => getString(p, 'metadata.namespace')));

  if (pods.length === 0 && nodes.length === 0) return <PageHeader title="Overview" />;
  return (
    <>
      <PageHeader
        title="Overview"
        note={`Kubernetes ${discovery.data?.serverVersion ?? ''} · ${nodes.length} nodes · ${spaces.size} namespaces with pods`}
      >
        {cpu?.available && (
          <SegmentedControl
            size="xs"
            aria-label="Time range of the charts"
            data={RANGES}
            value={minutes}
            onChange={setMinutes}
          />
        )}
      </PageHeader>
      <div className="nx-page">
        <Tiles>
          <Tile
            icon={IconServer}
            label="Nodes"
            value={health.ready}
            of={`of ${health.total} ready`}
            tone={health.notReady > 0 ? 'error' : 'ok'}
            sub={health.cordoned > 0 ? `${health.cordoned} cordoned` : 'all schedulable'}
            to={`${base}/core/Node`}
          />
          <Tile
            icon={IconBox}
            label="Pods"
            value={states[0]?.value ?? 0}
            of={`of ${pods.length} running`}
            tone={failing > 0 ? 'error' : 'ok'}
            sub={`${states[2]?.value ?? 0} failing, ${states[1]?.value ?? 0} pending`}
            to={`${base}/core/Pod`}
          />
          <Tile
            icon={IconStack2}
            label="Workloads"
            value={workloads.length - sick.length}
            of={`of ${workloads.length} healthy`}
            tone={sick.length > 0 ? 'warning' : 'ok'}
            sub="Deployments, StatefulSets, DaemonSets"
            to={`${base}/apps/Deployment`}
          />
          <Tile
            icon={IconCpu}
            label="CPU"
            value={`${percent(used.cpu, total.cpu)}%`}
            sub={`${cores(used.cpu)} of ${cores(total.cpu)} cores`}
            trend={trend(cpu)}
          />
          <Tile
            icon={IconDeviceSdCard}
            label="Memory"
            colour="var(--series-3)"
            value={`${percent(used.memory, total.memory)}%`}
            sub={`${memoryText(used.memory)} of ${memoryText(total.memory)}`}
            trend={trend(memory)}
          />
        </Tiles>
        <div className="nx-grid">
          <Panel
            title="Needs attention"
            icon={IconHeartbeat}
            note={wrong.length > 0 ? wrong.length : undefined}
            span={8}
            flush
          >
            {wrong.length === 0 ? (
              <p className="nx-empty">Everything runs as it should.</p>
            ) : (
              <ul className="nx-rows">
                {wrong.map((t) => (
                  <li key={t.key}>
                    <Badge icon={t.kind === 'Node' ? IconServer : IconBox} colour={toneColour(t.severity)} />
                    <span className="nx-grow">
                      <Link to={t.to}>{t.name}</Link>{' '}
                      <span className="kl-dim">
                        {[t.namespace, t.count > 1 ? `${t.count} pods` : ''].filter(Boolean).join(' · ')}
                      </span>
                      <span className="kl-sub nx-cut" title={t.message}>
                        {t.message}
                      </span>
                    </span>
                    <Pill status={{ text: t.reason, severity: t.severity }} />
                    <span className="kl-dim nx-age">{formatAge(t.since, now)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Pods by state" icon={IconChartDonut} span={4}>
            <Ring label="Pods by state" parts={states} unit="pods" size={124} />
          </Panel>
          {cpu?.available ? (
            <>
              <UsageChart
                cluster={cluster}
                metric="cpu"
                by="namespace"
                title="CPU by namespace"
                span={6}
                minutes={range.minutes}
              />
              <UsageChart
                cluster={cluster}
                metric="memory"
                by="namespace"
                title="Memory by namespace"
                span={6}
                minutes={range.minutes}
              />
            </>
          ) : (
            cpu && <NowByNamespace items={[...podUse.byKey.values()]} />
          )}
          <Panel
            title="Nodes"
            icon={IconServer}
            span={7}
            flush
            actions={<Link to={`${base}/core/Node`}>All nodes</Link>}
          >
            <table className="nx-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>CPU</th>
                  <th>Memory</th>
                  <th>Pods</th>
                </tr>
              </thead>
              <tbody>
                {nodes.map((n) => {
                  const name = getString(n, 'metadata.name');
                  const u = nodeUse.byKey.get(name);
                  const s = getKind('', 'Node').status?.(n) ?? { text: '', severity: 'unknown' as const };
                  return (
                    <tr key={name}>
                      <td>
                        <span className="nx-node">
                          <i
                            style={{ background: toneColour(s.severity) }}
                            role="img"
                            aria-label={s.text}
                            title={s.text}
                          />
                          <Link to={resourcePath({ cluster, group: '', kind: 'Node', name })}>{name}</Link>
                        </span>
                      </td>
                      <td>
                        {u && (
                          <Meter
                            label={`CPU of ${name}`}
                            used={u.cpuMillicores / 1000}
                            total={parseQuantity(getString(n, 'status.allocatable.cpu'))}
                          />
                        )}
                      </td>
                      <td>
                        {u && (
                          <Meter
                            label={`Memory of ${name}`}
                            used={u.memoryBytes}
                            total={parseQuantity(getString(n, 'status.allocatable.memory'))}
                            colour="var(--series-3)"
                          />
                        )}
                      </td>
                      <td>{pods.filter((p) => getString(p, 'spec.nodeName') === name).length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
          <Panel title="Warnings" icon={IconAlertTriangle} note="last hour" span={5}>
            <WarningColumns events={warnings} now={now} />
          </Panel>
          <Panel
            title="Latest events"
            icon={IconActivity}
            span={7}
            flush
            actions={<Link to={`${base}/core/Event`}>All events</Link>}
          >
            <Latest cluster={cluster} events={events} now={now} />
          </Panel>
          <Panel title="Platform" icon={IconPlugConnected} span={5} flush>
            <ul className="nx-rows">
              {active('flux') && (
                <Service
                  icon={IconGitBranch}
                  name="Flux"
                  to={`${base}/flux`}
                  bad={failedFlux(flux)}
                  total={flux.length}
                  what="objects"
                />
              )}
              {helm && (
                <Service
                  icon={IconPackage}
                  name="Helm"
                  to={`${base}/helm`}
                  bad={failedHelm(helm)}
                  total={helm.length}
                  what="releases"
                />
              )}
              {pools.length > 0 && (
                <Service
                  icon={IconServer}
                  name="Karpenter"
                  to={`${base}/modules/karpenter`}
                  bad={pools.filter((p) => conditionStatus('Ready')(p) !== 'True').length}
                  total={pools.length}
                  what="NodePools"
                />
              )}
              {vault && (
                <Service
                  icon={IconLockAccess}
                  name="Vault secrets"
                  to={`${base}/ricoberger.de/VaultSecret`}
                  bad={vault.failed}
                  total={vault.total}
                  what="secrets"
                />
              )}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}

function Service({
  icon,
  name,
  to,
  bad,
  total,
  what,
}: {
  icon: typeof IconBox;
  name: string;
  to: string;
  bad: number;
  total: number;
  what: string;
}) {
  return (
    <li>
      <Badge icon={icon} colour="var(--series-2)" />
      <span className="nx-grow">
        <Link to={to}>{name}</Link>
        <span className="kl-sub">{`${total - bad} of ${total} ${what} healthy`}</span>
      </span>
      <Pill
        status={bad > 0 ? { text: `${bad} failing`, severity: 'error' } : { text: 'Healthy', severity: 'ok' }}
      />
    </li>
  );
}

const when = (e: K8sObject) =>
  getString(e, 'lastTimestamp') || getString(e, 'eventTime') || getString(e, 'metadata.creationTimestamp');

function Latest({ cluster, events, now }: { cluster: string; events: K8sObject[]; now: number }) {
  const seen = new Set<string>();
  const rows = [...events]
    .sort((a, b) => when(b).localeCompare(when(a)))
    .filter((e) => {
      const key = `${getString(e, 'reason')}/${getString(e, 'involvedObject.name')}`;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, 5);
  return (
    <ul className="nx-rows">
      {rows.map((e) => {
        const kind = getString(e, 'involvedObject.kind');
        const name = getString(e, 'involvedObject.name');
        const count = getNumber(e, 'count');
        return (
          <li key={getString(e, 'metadata.uid')}>
            <KindBadge kind={kind} size={28} />
            <span className="nx-grow">
              <strong>{getString(e, 'reason')}</strong>{' '}
              <Link
                className="nx-plain"
                to={resourcePath({
                  cluster,
                  namespace:
                    kind === 'Node' || kind.startsWith('Node')
                      ? ''
                      : getString(e, 'involvedObject.namespace'),
                  group: kind.startsWith('Node') && kind !== 'Node' ? 'karpenter.sh' : '',
                  kind,
                  name,
                })}
              >
                {name}
              </Link>
              <span className="kl-sub nx-cut" title={getString(e, 'message')}>
                {getString(e, 'message')}
              </span>
            </span>
            {count > 1 && <span className="nx-chip">{`×${count}`}</span>}
            <span className="kl-dim nx-age">{formatAge(when(e), now)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Without a Prometheus there is no past to draw: what each namespace uses at this moment. */
function NowByNamespace({
  items,
}: {
  items: { namespace?: string; cpuMillicores: number; memoryBytes: number }[];
}) {
  const by = new Map<string, { cpu: number; memory: number }>();
  for (const i of items) {
    const s = by.get(i.namespace ?? '') ?? { cpu: 0, memory: 0 };
    by.set(i.namespace ?? '', { cpu: s.cpu + i.cpuMillicores, memory: s.memory + i.memoryBytes });
  }
  const names = [...by.keys()];
  const bars = (key: 'cpu' | 'memory', text: (n: number) => string) => {
    const rows = [...by].sort((a, b) => b[1][key] - a[1][key]);
    return (
      <div className="nx-bars">
        {rows.map(([n, v]) => (
          <div key={n}>
            <span>{n}</span>
            <Meter
              relative
              label={n}
              used={v[key]}
              total={rows[0]?.[1][key] ?? 1}
              text={text(v[key])}
              colour={slot(names.indexOf(n))}
            />
          </div>
        ))}
      </div>
    );
  };
  const note = 'now · charts over time need a Prometheus';
  return (
    <>
      <Panel title="CPU by namespace" icon={IconCpu} span={6} note={note}>
        {bars('cpu', cpuText)}
      </Panel>
      <Panel title="Memory by namespace" icon={IconDeviceSdCard} span={6} note={note}>
        {bars('memory', memoryText)}
      </Panel>
    </>
  );
}
