import { QuotaView } from './config';
import {
  IconBox,
  IconCheck,
  IconCpu,
  IconDeviceSdCard,
  IconGauge,
  IconListDetails,
  IconServer,
} from '@tabler/icons-react';
import { KindBadge, Panel, Ring, Tile, Tiles, toneColour } from '../../../components/Dashboard';
import { labelValue } from '../../../kinds/columns';
import { getKind } from '../../../kinds/registry';
import { get, getArray, getString } from '../../../lib/path';
import { formatBytes, parseQuantity } from '../../../lib/quantity';
import type { K8sObject } from '../../../state/live';
import { CordonedNode } from '../../actions/CordonedNode';
import { UsageChart, cores } from '../../metrics/MetricsPanel';
import { memoryText } from '../../metrics/columns';
import { usePodMetrics } from '../../metrics/useMetrics';
import { POD_ROWS, PodRows, podParts } from '../PodRows';
import { useKindItems, useKindList } from '../useDetails';
import { Chip, Facts, type Part, Ref, Text, nameOf } from './shared';

/** Memory comes in kibibytes, which nobody reads. */
const amount = (resource: string, v: string | undefined) =>
  v !== undefined && /memory|storage/.test(resource) ? formatBytes(parseQuantity(v)) : (v ?? '');

export function NodeView({ cluster, object, now }: Part) {
  const pods = useKindList(cluster, '', 'Pod', '', true, {
    fieldSelector: `spec.nodeName=${nameOf(object)}`,
    fields: POD_ROWS,
  });
  const taints = getArray(object, 'spec.taints');
  const capacity = Object.entries((get(object, 'status.capacity') ?? {}) as Record<string, string>)
    .filter(([, v]) => v !== '0')
    .sort(([a], [b]) => a.localeCompare(b));
  const allocatable = (get(object, 'status.allocatable') ?? {}) as Record<string, string>;
  return (
    <>
      <CordonedNode cluster={cluster} node={object} pods={pods.items} />
      <PodRows cluster={cluster} pods={pods.items} now={now} status={pods.status} title="Pods on this node" />
      <Panel title="Machine" icon={IconServer}>
        <Facts
          items={[
            ['Instance type', labelValue(object, 'node.kubernetes.io/instance-type')],
            ['Zone', labelValue(object, 'topology.kubernetes.io/zone')],
            ['Capacity type', labelValue(object, 'karpenter.sh/capacity-type')],
            [
              'NodePool',
              labelValue(object, 'karpenter.sh/nodepool') && (
                <Ref
                  cluster={cluster}
                  group="karpenter.sh"
                  kind="NodePool"
                  name={labelValue(object, 'karpenter.sh/nodepool')}
                />
              ),
            ],
            ['Kubelet', getString(object, 'status.nodeInfo.kubeletVersion')],
            [
              'Operating system',
              `${getString(object, 'status.nodeInfo.osImage')} (${getString(object, 'status.nodeInfo.architecture')})`,
            ],
            ['Container runtime', getString(object, 'status.nodeInfo.containerRuntimeVersion')],
            ['Internal IP', getString(getArray(object, 'status.addresses')[0], 'address')],
            [
              'Taints',
              taints.length > 0
                ? taints.map((t) => (
                    <Chip
                      key={getString(t, 'key')}
                      hue={toneColour('warning')}
                    >{`${getString(t, 'key')}${getString(t, 'value') && `=${getString(t, 'value')}`}: ${getString(t, 'effect')}`}</Chip>
                  ))
                : 'none',
            ],
          ]}
        />
      </Panel>
      {capacity.length > 0 && (
        <Panel title="Capacity" icon={IconGauge} flush>
          <table className="dash-table" aria-label="Capacity">
            <thead>
              <tr>
                <th>Resource</th>
                <th>Capacity</th>
                <th>For pods</th>
              </tr>
            </thead>
            <tbody>
              {capacity.map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td>{amount(k, v)}</td>
                  <td>{amount(k, allocatable[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}

export function NamespaceView({ cluster, object, now }: Part) {
  const ns = nameOf(object);
  const pods = useKindItems(cluster, '', 'Pod', ns, true, { fields: POD_ROWS });
  const quota = useKindItems(cluster, '', 'ResourceQuota', ns, true)[0];
  const counts: [string, string, K8sObject[]][] = [
    ['apps', 'Deployment', useKindItems(cluster, 'apps', 'Deployment', ns, true)],
    ['', 'Service', useKindItems(cluster, '', 'Service', ns, true)],
    ['', 'ConfigMap', useKindItems(cluster, '', 'ConfigMap', ns, true)],
    ['', 'Secret', useKindItems(cluster, '', 'Secret', ns, true)],
  ];
  const use = [...usePodMetrics(cluster, ns).byKey.values()];
  const s = getString(object, 'status.phase');
  return (
    <>
      <Tiles>
        <Tile
          icon={IconCheck}
          label="Status"
          value={<Text>{s}</Text>}
          tone={s === 'Active' ? 'ok' : 'warning'}
        />
        <Tile icon={IconCpu} label="CPU" value={cores(use.reduce((a, u) => a + u.cpuMillicores, 0) / 1000)} />
        <Tile
          icon={IconDeviceSdCard}
          colour="var(--series-3)"
          label="Memory"
          value={memoryText(use.reduce((a, u) => a + u.memoryBytes, 0))}
        />
      </Tiles>
      {pods.length > 0 && (
        <Panel title="Pods" icon={IconBox}>
          <Ring label="Pods by state" parts={podParts(pods)} unit="pods" />
        </Panel>
      )}
      {pods.length > 0 && (
        <UsageChart
          cluster={cluster}
          query={{ metric: 'memory', by: 'pod', namespace: ns }}
          title="Memory by pod"
          height={160}
        />
      )}
      <Panel title="What is in it" icon={IconListDetails} flush>
        <ul className="dash-rows">
          {counts.map(([, kind, items]) => (
            <li key={kind}>
              <KindBadge kind={kind} size={28} />
              <span className="dash-grow">
                {getKind('', kind).title === kind ? getKind('apps', kind).title : getKind('', kind).title}
              </span>
              <b>{items.length}</b>
            </li>
          ))}
        </ul>
      </Panel>
      {quota && <QuotaView cluster={cluster} object={quota} now={now} />}
    </>
  );
}
