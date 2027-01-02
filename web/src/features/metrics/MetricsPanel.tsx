import {
  IconArrowsLeftRight,
  IconBox,
  IconCpu,
  IconDeviceSdCard,
  IconRefresh,
  IconStack,
} from '@tabler/icons-react';
import { TimeSeries } from '../../components/charts/TimeSeries';
import { Panel, Tile, Tiles } from '../../components/Dashboard';
import { podRestarts, podsKind } from '../../kinds/core/pods';
import { getArray, getString } from '../../lib/path';
import { limitOf, requestOf } from '../../lib/podResources';
import { formatBytes, parseQuantity } from '../../lib/quantity';
import { useOnScreen } from '../../lib/useOnScreen';
import type { K8sObject } from '../../state/live';
import { useKindItems } from '../details/useDetails';
import { cpuText, memoryText } from './columns';
import { useNodeMetrics, usePodMetrics, useSeries, type Metric, type SeriesQuery } from './useMetrics';

export const rate = (v: number) => `${formatBytes(v)}/s`;
export const cores = (v: number) => cpuText(v * 1000);
const LOOK: Record<Metric, { title: string; icon: typeof IconCpu; format: (v: number) => string }> = {
  cpu: { title: 'CPU', icon: IconCpu, format: cores },
  memory: { title: 'Memory', icon: IconDeviceSdCard, format: memoryText },
  network: { title: 'Network', icon: IconArrowsLeftRight, format: rate },
};

/** A chart of one measure in its own panel; nothing without a Prometheus, or when the user may not see it. */
export function UsageChart({
  cluster,
  query,
  limits,
  span,
  height = 170,
  title,
}: {
  cluster: string;
  query: SeriesQuery;
  limits?: { name: string; value: number }[];
  span?: number;
  height?: number;
  title?: string;
}) {
  const [ref, onScreen] = useOnScreen();
  const answer = useSeries(cluster, query, onScreen);
  const { title: name, icon, format } = LOOK[query.metric];
  if (!answer?.available || answer.series.length === 0) return null;
  const several = answer.series.length > 1;
  const heading = title ?? name;
  return (
    <Panel ref={ref} title={heading} icon={icon} span={span} note={query.minutes ? undefined : 'last hour'}>
      <TimeSeries
        label={heading}
        times={answer.times}
        lines={several ? answer.series : answer.series.map((s) => ({ ...s, name }))}
        others={answer.others}
        format={format}
        bytes={query.metric !== 'cpu'}
        stacked={query.metric !== 'network' && several}
        height={height}
        {...(limits && { limits })}
        {...(query.metric === 'memory' && { colour: 'var(--series-3)' })}
      />
    </Panel>
  );
}

const shareTone = (percent: number) => (percent >= 90 ? 'error' : percent >= 75 ? 'warning' : undefined);

/** The request and the limit of a pod, as lines to compare its usage with. */
function bounds(pod: K8sObject, resource: 'cpu' | 'memory') {
  const [request, limit] = [requestOf(pod, resource), limitOf(pod, resource)];
  return [
    ...(request > 0 ? [{ name: 'Request', value: request }] : []),
    ...(limit !== undefined ? [{ name: 'Limit', value: limit }] : []),
  ];
}

function PodUsage({ cluster, pod }: { cluster: string; pod: K8sObject }) {
  const namespace = getString(pod, 'metadata.namespace');
  const name = getString(pod, 'metadata.name');
  const u = usePodMetrics(cluster, namespace).byKey.get(`${namespace}/${name}`);
  const request = requestOf(pod, 'cpu');
  const limit = limitOf(pod, 'memory');
  const status = podsKind.status?.(pod);
  const states = getArray(pod, 'status.containerStatuses');
  const up = states.filter((s) => (s as { ready?: boolean }).ready).length;
  const total = getArray(pod, 'spec.containers').length;
  const restarts = podRestarts(pod);
  return (
    <>
      <Tiles>
        <Tile
          icon={IconStack}
          label="Containers"
          value={up}
          of={`of ${total} ready`}
          tone={up === total ? 'ok' : status?.severity === 'ok' ? undefined : status?.severity}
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
          sub={request > 0 ? `requests ${cores(request)}` : 'no request'}
        />
        <Tile
          icon={IconDeviceSdCard}
          label="Memory"
          value={u ? memoryText(u.memoryBytes) : '–'}
          colour="var(--series-3)"
          sub={limit ? `limit ${memoryText(limit)}` : 'no limit'}
        />
      </Tiles>
      <UsageChart
        cluster={cluster}
        query={{ metric: 'cpu', by: 'pod', namespace, names: [name] }}
        limits={bounds(pod, 'cpu')}
        height={150}
      />
      <UsageChart
        cluster={cluster}
        query={{ metric: 'memory', by: 'pod', namespace, names: [name] }}
        limits={bounds(pod, 'memory')}
        height={150}
      />
      <UsageChart
        cluster={cluster}
        query={{ metric: 'network', by: 'pod', namespace, names: [name] }}
        height={150}
      />
    </>
  );
}

function NodeUsage({ cluster, node }: { cluster: string; node: K8sObject }) {
  const name = getString(node, 'metadata.name');
  const u = useNodeMetrics(cluster).byKey.get(name);
  const pods = useKindItems(cluster, '', 'Pod', '', true, {
    fieldSelector: `spec.nodeName=${name}`,
  });
  const cpu = parseQuantity(getString(node, 'status.allocatable.cpu'));
  const memory = parseQuantity(getString(node, 'status.allocatable.memory'));
  const room = getString(node, 'status.allocatable.pods');
  const share = (used: number, of: number) => (of > 0 ? Math.round((used / of) * 100) : 0);
  const c = u ? share(u.cpuMillicores / 1000, cpu) : 0;
  const m = u ? share(u.memoryBytes, memory) : 0;
  return (
    <>
      <Tiles>
        <Tile
          icon={IconCpu}
          label="CPU"
          value={u ? `${c}%` : '–'}
          tone={shareTone(c)}
          sub={u && `${cpuText(u.cpuMillicores)} of ${cores(cpu)}`}
        />
        <Tile
          icon={IconDeviceSdCard}
          label="Memory"
          value={u ? `${m}%` : '–'}
          tone={shareTone(m)}
          colour="var(--series-3)"
          sub={u && `${memoryText(u.memoryBytes)} of ${memoryText(memory)}`}
        />
        <Tile icon={IconBox} label="Pods" value={pods.length} sub={room && `room for ${room}`} />
      </Tiles>
      <UsageChart
        cluster={cluster}
        query={{ metric: 'cpu', by: 'node', names: [name] }}
        limits={[{ name: 'Allocatable', value: cpu }]}
        height={150}
      />
      <UsageChart
        cluster={cluster}
        query={{ metric: 'memory', by: 'node', names: [name] }}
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
      <div className="dash-page">
        <PodUsage cluster={cluster} pod={object} />
      </div>
    );
  if (kind === 'Node')
    return (
      <div className="dash-page">
        <NodeUsage cluster={cluster} node={object} />
      </div>
    );
  return null;
}
