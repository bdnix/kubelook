import { IconBadge, toneColour } from '../../components/Dashboard';
import type { GraphNode, GraphStatus } from '../../components/Graph';
import { kindLook } from '../../kinds/icons';

/** A node as the `map.open` channel sends it. */
export interface MapNode {
  id: string;
  group: string;
  kind: string;
  namespace: string;
  name: string;
  /** The phase of a pod; other kinds have none. */
  status?: string;
}

/** What the phase of a pod means on the map; other kinds have no status. */
const PHASES: Record<string, { text: string; status: GraphStatus }> = {
  Running: { text: 'running', status: 'ok' },
  Succeeded: { text: 'succeeded', status: 'ok' },
  Pending: { text: 'pending', status: 'warning' },
  Failed: { text: 'failed', status: 'error' },
};
const UNKNOWN = { text: 'unknown', status: 'unknown' as const };

/** The nodes of the server as graph nodes. */
export function mapNodes(nodes: MapNode[]): GraphNode[] {
  return nodes.map((n) => {
    const phase = n.kind === 'Pod' ? (PHASES[n.status ?? ''] ?? UNKNOWN) : undefined;
    const facts = [
      ...(n.namespace ? [`Namespace ${n.namespace}`] : []),
      ...(n.kind === 'Pod' && n.status ? [`Phase ${n.status}`] : []),
    ];
    return {
      id: n.id,
      kind: n.kind,
      name: n.name,
      status: phase?.status ?? 'unknown',
      statusText: phase?.text ?? '',
      facts,
    };
  });
}

const KINDS = [
  'Ingress',
  'Gateway',
  'VirtualService',
  'HTTPRoute',
  'GRPCRoute',
  'Service',
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'Pod',
  'ConfigMap',
  'Secret',
  'PersistentVolumeClaim',
  'HelmRelease',
];
/** Explained only when the map shows one: few clusters have them. */
const WHEN_SHOWN = ['Gateway', 'VirtualService', 'GRPCRoute'];
const STATES: [GraphStatus & ('ok' | 'warning' | 'error'), string][] = [
  ['ok', 'Pod running'],
  ['warning', 'Pod pending'],
  ['error', 'Pod failed'],
];

/** What the icons and the dots mean. */
export function Legend({ nodes = [] }: { nodes?: { kind: string }[] }) {
  const kinds = KINDS.filter((k) => !WHEN_SHOWN.includes(k) || nodes.some((n) => n.kind === k));
  return (
    <section aria-label="Legend" className="dash-legend">
      {kinds.map((kind) => (
        <span key={kind}>
          <IconBadge icon={kindLook(kind).Icon} colour={kindLook(kind).colour} size={22} />
          {kind}
        </span>
      ))}
      {STATES.map(([status, text]) => (
        <span key={status}>
          <i style={{ background: toneColour(status) }} />
          {text}
        </span>
      ))}
    </section>
  );
}
