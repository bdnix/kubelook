import {
  IconActivity,
  IconBox,
  IconCpu,
  IconDeviceSdCard,
  IconHeartbeat,
  IconServer,
  type Icon,
} from '@tabler/icons-react';
import { Link } from 'react-router';
import { findResource, type Discovery } from '../../api/discovery';
import { slot } from '../../components/charts/TimeSeries';
import { IconBadge, KindBadge, Meter, Panel, Pill, toneColour } from '../../components/Dashboard';
import { nodesKind } from '../../kinds/core/cluster';
import { formatAge } from '../../lib/age';
import { eventCount, eventMessage, eventSubject, eventTime } from '../../lib/events';
import { getString } from '../../lib/path';
import { clusterPath, resourcePath } from '../../lib/paths';
import { parseQuantity } from '../../lib/quantity';
import type { K8sObject } from '../../state/live';
import { cpuText, memoryText } from '../metrics/columns';
import type { MetricItem } from '../metrics/useMetrics';
import type { Trouble } from './troubles';

/** What is wrong, the worst first. */
export function NeedsAttention({ cluster, list, now }: { cluster: string; list: Trouble[]; now: number }) {
  return (
    <Panel title="Needs attention" icon={IconHeartbeat} note={list.length || undefined} span={8} flush>
      {list.length === 0 && <p className="dash-empty">Everything runs as it should.</p>}
      <ul className="dash-rows dash-scroll" aria-label="Needs attention">
        {list.map((t) => (
          <li key={`${t.kind}/${t.namespace}/${t.name}/${t.reason}`}>
            <IconBadge icon={t.kind === 'Node' ? IconServer : IconBox} colour={toneColour(t.severity)} />
            <span className="dash-grow">
              <Link
                to={resourcePath({
                  cluster,
                  namespace: t.namespace,
                  group: '',
                  kind: t.kind,
                  name: t.example,
                })}
              >
                {t.name}
              </Link>{' '}
              <span className="kl-dim">
                {[t.namespace, t.count > 1 ? `${t.count} pods` : ''].filter(Boolean).join(' · ')}
              </span>
              <span className="kl-sub dash-cut" title={t.message}>
                {t.message}
              </span>
            </span>
            <Pill status={{ text: t.reason, severity: t.severity }} />
            <span className="kl-dim dash-age">{formatAge(t.since, now)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const MAX_NODES = 8;

/** The nodes that need a look: those that are not ready, then the fullest. */
export function NodeTable({
  cluster,
  nodes,
  pods,
  usage,
}: {
  cluster: string;
  nodes: K8sObject[];
  /** Undefined when the user may not list them. */
  pods: K8sObject[] | undefined;
  usage: Map<string, MetricItem>;
}) {
  const count = new Map<string, number>();
  for (const p of pods ?? []) {
    const on = getString(p, 'spec.nodeName');
    count.set(on, (count.get(on) ?? 0) + 1);
  }
  const rows = nodes
    .map((n) => {
      const name = getString(n, 'metadata.name');
      const u = usage.get(name);
      const cpu = parseQuantity(getString(n, 'status.allocatable.cpu'));
      const memory = parseQuantity(getString(n, 'status.allocatable.memory'));
      const status = nodesKind.status?.(n) ?? { text: '', severity: 'unknown' as const };
      const load = u ? Math.max(u.cpuMillicores / 1000 / (cpu || 1), u.memoryBytes / (memory || 1)) : 0;
      return { name, u, cpu, memory, status, load: status.severity === 'ok' ? load : Infinity };
    })
    .sort((a, b) => (a.load === b.load ? a.name.localeCompare(b.name) : b.load - a.load))
    .slice(0, MAX_NODES);
  const all = `${clusterPath(cluster)}/core/Node`;
  return (
    <Panel
      title="Nodes"
      icon={IconServer}
      span={7}
      flush
      actions={<Link to={all}>{nodes.length > MAX_NODES ? `All ${nodes.length} nodes` : 'All nodes'}</Link>}
    >
      <table className="dash-table" aria-label="Nodes">
        <thead>
          <tr>
            <th>Name</th>
            <th>CPU</th>
            <th>Memory</th>
            {pods && <th>Pods</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, u, cpu, memory, status }) => (
            <tr key={name}>
              <td>
                <span className="dash-node">
                  <i
                    style={{ background: toneColour(status.severity) }}
                    role="img"
                    aria-label={status.text}
                    title={status.text}
                  />
                  <Link to={resourcePath({ cluster, group: '', kind: 'Node', name })}>{name}</Link>
                </span>
              </td>
              <td>
                {u ? <Meter label={`CPU of ${name}`} used={u.cpuMillicores / 1000} total={cpu} /> : '–'}
              </td>
              <td>
                {u ? (
                  <Meter
                    label={`Memory of ${name}`}
                    used={u.memoryBytes}
                    total={memory}
                    colour="var(--series-3)"
                  />
                ) : (
                  '–'
                )}
              </td>
              {pods && <td>{count.get(name) ?? 0}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

const MAX_EVENTS = 5;

/** The newest events; one per reason and object. */
export function LatestEvents({
  cluster,
  events,
  discovery,
  now,
}: {
  cluster: string;
  events: K8sObject[];
  discovery: Discovery | undefined;
  now: number;
}) {
  const seen = new Set<string>();
  const rows = [...events]
    .sort((a, b) => (Date.parse(eventTime(b)) || 0) - (Date.parse(eventTime(a)) || 0))
    .filter((e) => {
      const s = eventSubject(e);
      const key = `${getString(e, 'reason')}/${s.kind}/${s.namespace}/${s.name}`;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, MAX_EVENTS);
  return (
    <Panel
      title="Latest events"
      icon={IconActivity}
      span={7}
      flush
      actions={<Link to={`${clusterPath(cluster)}/core/Event`}>All events</Link>}
    >
      {rows.length === 0 && <p className="dash-empty">The cluster holds no events.</p>}
      <ul className="dash-rows" aria-label="Latest events">
        {rows.map((e) => {
          const s = eventSubject(e);
          const served = discovery && findResource(discovery, s.group, s.kind);
          const count = eventCount(e);
          return (
            <li key={getString(e, 'metadata.uid') || getString(e, 'metadata.name')}>
              <KindBadge kind={s.kind} size={28} />
              <span className="dash-grow">
                <strong>{getString(e, 'reason')}</strong>{' '}
                {served ? (
                  <Link
                    className="dash-plain"
                    to={resourcePath({
                      cluster,
                      namespace: served.namespaced ? s.namespace : '',
                      group: s.group,
                      kind: s.kind,
                      name: s.name,
                    })}
                  >
                    {s.name}
                  </Link>
                ) : (
                  <span className="kl-dim">{s.name}</span>
                )}
                <span className="kl-sub dash-cut" title={eventMessage(e)}>
                  {eventMessage(e)}
                </span>
              </span>
              {count > 1 && <span className="dash-chip">{`×${count}`}</span>}
              <span className="kl-dim dash-age">{formatAge(eventTime(e), now)}</span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export interface Part {
  icon: Icon;
  name: string;
  to: string;
  bad: number;
  total: number;
  what: string;
}

/** What runs on top of the cluster, each with how much of it is healthy. */
export function Platform({ parts, icon }: { parts: Part[]; icon: Icon }) {
  if (parts.length === 0) return null;
  return (
    <Panel title="Platform" icon={icon} span={5} flush>
      <ul className="dash-rows" aria-label="Platform">
        {parts.map((p) => (
          <li key={p.name}>
            <IconBadge icon={p.icon} colour="var(--series-2)" />
            <span className="dash-grow">
              <Link to={p.to}>{p.name}</Link>
              <span className="kl-sub">{`${p.total - p.bad} of ${p.total} ${p.what} healthy`}</span>
            </span>
            <Pill
              status={
                p.bad > 0
                  ? { text: `${p.bad} failing`, severity: 'error' }
                  : { text: 'Healthy', severity: 'ok' }
              }
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const MAX_NAMESPACES = 7;

/** Without a Prometheus there is no past to draw: what each namespace uses at this moment. */
export function NowByNamespace({ items }: { items: MetricItem[] }) {
  if (items.length === 0) return null;
  const by = new Map<string, { cpu: number; memory: number }>();
  for (const i of items) {
    const s = by.get(i.namespace ?? '') ?? { cpu: 0, memory: 0 };
    by.set(i.namespace ?? '', { cpu: s.cpu + i.cpuMillicores, memory: s.memory + i.memoryBytes });
  }
  const names = [...by.keys()].sort();
  const bars = (title: string, icon: Icon, key: 'cpu' | 'memory', text: (n: number) => string) => {
    const rows = [...by].sort((a, b) => b[1][key] - a[1][key]).slice(0, MAX_NAMESPACES);
    return (
      <Panel title={title} icon={icon} span={6} note="now · charts over time need a Prometheus">
        <div className="dash-bars">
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
      </Panel>
    );
  };
  return (
    <>
      {bars('CPU by namespace', IconCpu, 'cpu', cpuText)}
      {bars('Memory by namespace', IconDeviceSdCard, 'memory', memoryText)}
    </>
  );
}
