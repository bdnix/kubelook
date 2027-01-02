import { SegmentedControl } from '@mantine/core';
import {
  IconAlertTriangle,
  IconBox,
  IconChartDonut,
  IconCpu,
  IconDeviceSdCard,
  IconGitBranch,
  IconLockAccess,
  IconPackage,
  IconPlugConnected,
  IconServer,
  IconStack2,
} from '@tabler/icons-react';
import { useState } from 'react';
import { useDiscovery } from '../../api/discovery';
import { Panel, Ring, Tile, Tiles } from '../../components/Dashboard';
import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import { PageHeader } from '../../components/Page';
import { conditionStatus } from '../../kinds/columns';
import { getKind } from '../../kinds/registry';
import { useNow } from '../../lib/clock';
import { useOnScreen } from '../../lib/useOnScreen';
import { getString } from '../../lib/path';
import { clusterPath } from '../../lib/paths';
import { parseQuantity } from '../../lib/quantity';
import type { K8sObject, LiveEntry } from '../../state/live';
import { podParts } from '../details/PodRows';
import { useKindList } from '../details/useDetails';
import { useReleases } from '../helm/api';
import { memoryText } from '../metrics/columns';
import { cores, UsageChart } from '../metrics/MetricsPanel';
import { useNodeMetrics, usePodMetrics, useSeries, type SeriesAnswer } from '../metrics/useMetrics';
import { UsageRefresh } from '../metrics/UsageRefresh';
import { useModules } from '../modules/useModules';
import { useVaultSecretHealth } from '../vaultsecrets/useVaultSecretHealth';
import { LatestEvents, NeedsAttention, NodeTable, NowByNamespace, Platform, type Part } from './panels';
import { failedFlux, failedHelm, nodeHealth } from './triage';
import { troubles } from './troubles';
import { WarningColumns } from './WarningColumns';

const RANGES = [
  { value: '60', label: '1 h' },
  { value: '360', label: '6 h' },
  { value: '1440', label: '24 h' },
];

/** The items of a list, or undefined when there is none to show: the user may not list them, or it still loads. */
const shown = (l: LiveEntry) => (l.status === 'live' || l.status === 'paused' ? l.items : undefined);

/** The lines of a series added up, for the small line of a tile. */
function sumOf(a: SeriesAnswer | undefined): number[] | undefined {
  if (!a?.available) return undefined;
  const lines = [...a.series, ...(a.others ? [a.others] : [])];
  return a.times.map((_, i) => lines.reduce((s, l) => s + (l.values[i] ?? 0), 0));
}

const percent = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** How much of the cluster is in use, from the nodes and what they report. */
function capacity(nodes: K8sObject[], usage: Map<string, { cpuMillicores: number; memoryBytes: number }>) {
  const whole = (path: string) => nodes.reduce((s, n) => s + (parseQuantity(getString(n, path)) || 0), 0);
  const used = [...usage.values()];
  return {
    cpu: {
      used: used.reduce((s, u) => s + u.cpuMillicores / 1000, 0),
      of: whole('status.allocatable.cpu'),
    },
    memory: { used: used.reduce((s, u) => s + u.memoryBytes, 0), of: whole('status.allocatable.memory') },
  };
}

/** What runs on top of the cluster: the modules that are there, with how many of their objects fail. */
function usePlatform(cluster: string): Part[] {
  const base = clusterPath(cluster);
  const modules = useModules(cluster);
  const active = (name: string) => modules?.some((m) => m.name === name && m.active) ?? false;
  const kustomizations = useKindList(
    cluster,
    'kustomize.toolkit.fluxcd.io',
    'Kustomization',
    '',
    active('flux'),
  );
  const helmReleases = useKindList(cluster, 'helm.toolkit.fluxcd.io', 'HelmRelease', '', active('flux'));
  const pools = useKindList(cluster, 'karpenter.sh', 'NodePool', '', active('karpenter'));
  const vault = useVaultSecretHealth(cluster, active('vaultSecrets'));
  const helm = useReleases(cluster).data;
  const flux = [...kustomizations.items, ...helmReleases.items];
  const parts: (Part | false)[] = [
    flux.length > 0 && {
      icon: IconGitBranch,
      name: 'Flux',
      to: `${base}/flux`,
      bad: failedFlux(flux),
      total: flux.length,
      what: 'objects',
    },
    helm !== undefined &&
      helm.length > 0 && {
        icon: IconPackage,
        name: 'Helm',
        to: `${base}/helm`,
        bad: failedHelm(helm),
        total: helm.length,
        what: 'releases',
      },
    pools.items.length > 0 && {
      icon: IconServer,
      name: 'Karpenter',
      to: `${base}/modules/karpenter`,
      bad: pools.items.filter((p) => conditionStatus('Ready')(p) !== 'True').length,
      total: pools.items.length,
      what: 'NodePools',
    },
    vault !== undefined && {
      icon: IconLockAccess,
      name: 'Vault secrets',
      to: `${base}/ricoberger.de/VaultSecret`,
      bad: vault.failed,
      total: vault.total,
      what: 'secrets',
    },
  ];
  return parts.filter((p) => p !== false);
}

/**
 * The landing page of a cluster: its size and load, what is wrong, how it got there, and what runs on top. What the user
 * may not list is left out.
 */
export function OverviewPage({ cluster }: { cluster: string }) {
  const now = useNow(60_000);
  const [range, setRange] = useState('60');
  const minutes = Number(range);
  const base = clusterPath(cluster);
  const discovery = useDiscovery(cluster);
  const podList = useKindList(cluster, '', 'Pod', '');
  const nodeList = useKindList(cluster, '', 'Node', '');
  const eventList = useKindList(cluster, 'events.k8s.io', 'Event', '');
  const deployments = useKindList(cluster, 'apps', 'Deployment', '');
  const statefulSets = useKindList(cluster, 'apps', 'StatefulSet', '');
  const daemonSets = useKindList(cluster, 'apps', 'DaemonSet', '');
  const platform = usePlatform(cluster);
  const nodeUse = useNodeMetrics(cluster);
  const podUse = usePodMetrics(cluster, '');
  const [tiles, tilesOnScreen] = useOnScreen();
  const cpu = useSeries(cluster, { metric: 'cpu', by: 'node', minutes }, tilesOnScreen);
  const memory = useSeries(cluster, { metric: 'memory', by: 'node', minutes }, tilesOnScreen);
  // The chart below refreshes it; here it only says whether there is one.
  const byNamespace = useSeries(cluster, { metric: 'cpu', by: 'namespace', minutes }, false);

  const [pods, nodes, events] = [shown(podList), shown(nodeList), shown(eventList)];
  if (!pods && !nodes && !events) {
    const lists = [podList, nodeList, eventList];
    if (lists.some((l) => l.status === 'loading'))
      return (
        <>
          <PageHeader title="Overview" />
          <Loading lines={8} />
        </>
      );
    return (
      <>
        <PageHeader title="Overview" />
        <EmptyState title="There is no overview with your rights.">
          {`It needs to list pods, nodes or events in the whole cluster. ${podList.error?.message ?? ''} What you may see is in the lists on the left, one namespace at a time.`}
        </EmptyState>
      </>
    );
  }

  const phases: Record<string, string> = { Pending: 'Pending', Completed: 'Succeeded' };
  const states = podParts(pods ?? []).map((p) => {
    const phase = phases[p.label];
    if (!phase || p.value === 0) return p;
    return {
      ...p,
      to: `${clusterPath(cluster)}/core/Pod?filter=${encodeURIComponent(`status.phase = ${phase}`)}`,
    };
  });
  const of = (label: string) => states.find((s) => s.label === label)?.value ?? 0;
  const health = nodeHealth(nodes ?? []);
  const severities = (l: LiveEntry, kind: string) =>
    (shown(l) ?? []).map((w) => getKind('apps', kind).status?.(w).severity ?? 'ok');
  const workloads = [
    ...severities(deployments, 'Deployment'),
    ...severities(statefulSets, 'StatefulSet'),
    ...severities(daemonSets, 'DaemonSet'),
  ];
  const healthy = workloads.filter((w) => w === 'ok').length;
  const load = capacity(nodes ?? [], nodeUse.byKey);
  const measured = nodes !== undefined && nodeUse.byKey.size > 0;
  const spaces = new Set((pods ?? []).map((p) => getString(p, 'metadata.namespace'))).size;
  const facts = [
    discovery.data && `Kubernetes ${discovery.data.serverVersion}`,
    nodes && `${nodes.length} ${nodes.length === 1 ? 'node' : 'nodes'}`,
    pods && `${spaces} ${spaces === 1 ? 'namespace' : 'namespaces'} with pods`,
  ].filter(Boolean);
  const history = byNamespace?.available || cpu?.available;

  return (
    <>
      <PageHeader title="Overview" note={facts.join(' · ')}>
        <UsageRefresh cluster={cluster} />
        {history && (
          <SegmentedControl
            size="xs"
            aria-label="Time range of the charts"
            data={RANGES}
            value={range}
            onChange={setRange}
          />
        )}
      </PageHeader>
      <div className="dash-page">
        <Tiles ref={tiles}>
          {nodes && (
            <Tile
              icon={IconServer}
              label="Nodes"
              value={health.ready}
              of={`of ${health.total} ready`}
              tone={health.notReady > 0 ? 'error' : health.underPressure > 0 ? 'warning' : 'ok'}
              sub={
                [
                  health.underPressure > 0 && `${health.underPressure} under pressure`,
                  health.cordoned > 0 && `${health.cordoned} cordoned`,
                ]
                  .filter(Boolean)
                  .join(', ') || 'all schedulable'
              }
              to={`${base}/core/Node`}
            />
          )}
          {pods && (
            <Tile
              icon={IconBox}
              label="Pods"
              value={of('Running')}
              of={`of ${pods.length - of('Completed')} running`}
              tone={of('Failing') > 0 ? 'error' : of('Pending') > 0 ? 'warning' : 'ok'}
              sub={`${of('Failing')} failing, ${of('Pending')} pending`}
              to={`${base}/core/Pod`}
            />
          )}
          {workloads.length > 0 && (
            <Tile
              icon={IconStack2}
              label="Workloads"
              value={healthy}
              of={`of ${workloads.length} healthy`}
              tone={healthy < workloads.length ? 'warning' : 'ok'}
              sub="Deployments, StatefulSets, DaemonSets"
              to={`${base}/apps/Deployment`}
            />
          )}
          {measured && (
            <>
              <Tile
                icon={IconCpu}
                label="CPU"
                value={`${percent(load.cpu.used, load.cpu.of)}%`}
                sub={`${cores(load.cpu.used)} of ${cores(load.cpu.of)} cores`}
                trend={sumOf(cpu)}
              />
              <Tile
                icon={IconDeviceSdCard}
                label="Memory"
                colour="var(--series-3)"
                value={`${percent(load.memory.used, load.memory.of)}%`}
                sub={`${memoryText(load.memory.used)} of ${memoryText(load.memory.of)}`}
                trend={sumOf(memory)}
              />
            </>
          )}
        </Tiles>
        <div className="dash-grid">
          <NeedsAttention
            cluster={cluster}
            list={troubles(pods ?? [], nodes ?? [], events ?? [], now)}
            now={now}
          />
          {pods && (
            <Panel title="Pods by state" icon={IconChartDonut} span={4}>
              <Ring label="Pods by state" parts={states} unit="pods" size={124} />
            </Panel>
          )}
          {byNamespace && !byNamespace.available ? (
            <NowByNamespace items={[...podUse.byKey.values()]} />
          ) : (
            <>
              <UsageChart
                cluster={cluster}
                query={{ metric: 'cpu', by: 'namespace', minutes }}
                title="CPU by namespace"
                span={6}
              />
              <UsageChart
                cluster={cluster}
                query={{ metric: 'memory', by: 'namespace', minutes }}
                title="Memory by namespace"
                span={6}
              />
            </>
          )}
          {nodes && <NodeTable cluster={cluster} nodes={nodes} pods={pods} usage={nodeUse.byKey} />}
          {events && (
            <Panel title="Warnings" icon={IconAlertTriangle} note="last hour" span={5}>
              <WarningColumns events={events} now={now} />
            </Panel>
          )}
          {events && <LatestEvents cluster={cluster} events={events} discovery={discovery.data} now={now} />}
          <Platform parts={platform} icon={IconPlugConnected} />
        </div>
      </div>
    </>
  );
}
