import {
  IconArrowsLeftRight,
  IconBox,
  IconCpu,
  IconDeviceSdCard,
  IconRefresh,
  IconStack,
} from '@tabler/icons-react';
import { cpuText, memoryText } from '../../features/metrics/columns';
import { useNodeMetrics, usePodMetrics } from '../../features/metrics/useMetrics';
import { useKindItems } from '../../features/details/useDetails';
import { podRestarts } from '../../kinds/core/pods';
import { getArray, getString } from '../../lib/path';
import { formatBytes, parseQuantity } from '../../lib/quantity';
import type { K8sObject } from '../../state/live';
import { memoryLimit, Panel, Tile, Tiles } from './parts';
import { TimeSeries } from './TimeSeries';
import { useSeries, type Metric } from './useSeries';

export const rate = (v: number) => `${formatBytes(v)}/s`;
export const cores = (v: number) => cpuText(v * 1000);
const LOOK: Record<Metric, { title: string; icon: typeof IconCpu; format: (v: number) => string }> = {
  cpu: { title: 'CPU', icon: IconCpu, format: cores },
  memory: { title: 'Memory', icon: IconDeviceSdCard, format: memoryText },
  network: { title: 'Network', icon: IconArrowsLeftRight, format: rate },
};

/** A chart of one measure in its own panel; nothing without a Prometheus. */
export function UsageChart({
  cluster,
  metric,
  by,
  names,
  namespace,
  minutes,
  limits,
  span,
  height = 170,
  title,
}: {
  cluster: string;
  metric: Metric;
  by: 'namespace' | 'node' | 'pod' | 'direction';
  names?: string[];
  namespace?: string;
  minutes?: number;
  limits?: { name: string; value: number }[];
  span?: number;
  height?: number;
  title?: string;
}) {
  const answer = useSeries(cluster, metric, by, { names, namespace, minutes });
  const { title: name, icon, format } = LOOK[metric];
  if (!answer?.available || answer.series.length === 0) return null;
  const heading = title ?? name;
  return (
    <Panel title={heading} icon={icon} span={span} note={minutes ? undefined : 'last hour'}>
      <TimeSeries
        label={heading}
        lines={
          by === 'direction' || answer.series.length > 1
            ? answer.series
            : [{ ...answer.series[0], name, points: answer.series[0]?.points ?? [] }]
        }
        format={format}
        bytes={metric !== 'cpu'}
        stacked={by !== 'direction' && answer.series.length > 1}
        height={height}
        limits={limits}
        {...(metric === 'memory' && { colour: 'var(--series-3)' })}
      />
    </Panel>
  );
}

const sum = (pod: K8sObject, path: string) =>
  getArray(pod, 'spec.containers')
    .map((c) => parseQuantity(getString(c, path)))
    .filter(Number.isFinite)
    .reduce((a, b) => a + b, 0);

function PodUsage({ cluster, pod }: { cluster: string; pod: K8sObject }) {
  const namespace = getString(pod, 'metadata.namespace');
  const name = getString(pod, 'metadata.name');
  const u = usePodMetrics(cluster, namespace).byKey.get(`${namespace}/${name}`);
  const request = { cpu: sum(pod, 'resources.requests.cpu'), memory: sum(pod, 'resources.requests.memory') };
  const limit = memoryLimit(pod);
  const states = getArray(pod, 'status.containerStatuses');
  const up = states.filter((s) => (s as { ready?: boolean }).ready).length;
  const total = getArray(pod, 'spec.containers').length;
  const restarts = podRestarts(pod);
  const compare = (r: number, l?: number) => [
    ...(r > 0 ? [{ name: 'Request', value: r }] : []),
    ...(l !== undefined ? [{ name: 'Limit', value: l }] : []),
  ];
  return (
    <>
      <Tiles>
        <Tile
          icon={IconStack}
          label="Containers"
          value={up}
          of={`of ${total} ready`}
          tone={up < total ? 'error' : 'ok'}
        />
        <Tile
          icon={IconRefresh}
          label="Restarts"
          value={restarts}
          tone={restarts > 5 ? 'warning' : undefined}
          colour="var(--series-other)"
        />
        <Tile
          icon={IconCpu}
          label="CPU"
          value={u ? cpuText(u.cpuMillicores) : '–'}
          sub={request.cpu > 0 ? `requests ${cores(request.cpu)}` : 'no request'}
        />
        <Tile
          icon={IconDeviceSdCard}
          label="Memory"
          value={u ? memoryText(u.memoryBytes) : '–'}
          colour="var(--series-3)"
          sub={limit ? `limit ${memoryText(limit)}` : 'no limit'}
        />
      </Tiles>
      {u && (
        <>
          <UsageChart
            cluster={cluster}
            metric="cpu"
            by="pod"
            names={[name]}
            limits={compare(request.cpu)}
            height={150}
          />
          <UsageChart
            cluster={cluster}
            metric="memory"
            by="pod"
            names={[name]}
            limits={compare(request.memory, limit)}
            height={150}
          />
          <UsageChart cluster={cluster} metric="network" by="direction" names={[name]} height={150} />
        </>
      )}
    </>
  );
}

function NodeUsage({ cluster, node }: { cluster: string; node: K8sObject }) {
  const name = getString(node, 'metadata.name');
  const u = useNodeMetrics(cluster).byKey.get(name);
  const pods = useKindItems(cluster, '', 'Pod', '', true).filter(
    (p) => getString(p, 'spec.nodeName') === name,
  );
  const cpu = parseQuantity(getString(node, 'status.allocatable.cpu'));
  const memory = parseQuantity(getString(node, 'status.allocatable.memory'));
  const room = getString(node, 'status.allocatable.pods');
  const share = (used: number, of: number) => (of > 0 ? Math.round((used / of) * 100) : 0);
  const tone = (p: number) => (p >= 90 ? 'error' : p >= 75 ? 'warning' : undefined);
  const c = u ? share(u.cpuMillicores / 1000, cpu) : 0;
  const m = u ? share(u.memoryBytes, memory) : 0;
  return (
    <>
      <Tiles>
        <Tile
          icon={IconCpu}
          label="CPU"
          value={u ? `${c}%` : '–'}
          tone={tone(c)}
          sub={u && `${cpuText(u.cpuMillicores)} of ${cores(cpu)}`}
        />
        <Tile
          icon={IconDeviceSdCard}
          label="Memory"
          value={u ? `${m}%` : '–'}
          tone={tone(m)}
          colour="var(--series-3)"
          sub={u && `${memoryText(u.memoryBytes)} of ${memoryText(memory)}`}
        />
        <Tile icon={IconBox} label="Pods" value={pods.length} sub={`room for ${room}`} />
      </Tiles>
      <UsageChart
        cluster={cluster}
        metric="cpu"
        by="node"
        names={[name]}
        limits={[{ name: 'Allocatable', value: cpu }]}
        height={150}
      />
      <UsageChart
        cluster={cluster}
        metric="memory"
        by="node"
        names={[name]}
        limits={[{ name: 'Allocatable', value: memory }]}
        height={150}
      />
    </>
  );
}

/** What a pod or node uses: the numbers of now, and the last hour as charts when the cluster has a Prometheus. */
export function MetricsPanel({
  cluster,
  kind,
  object,
}: {
  cluster: string;
  kind: string;
  object: K8sObject;
}) {
  if (kind === 'Pod')
    return (
      <div className="nx-page">
        <PodUsage cluster={cluster} pod={object} />
      </div>
    );
  if (kind === 'Node')
    return (
      <div className="nx-page">
        <NodeUsage cluster={cluster} node={object} />
      </div>
    );
  return null;
}
