import type { Icon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Severity, Status } from '../../kinds/types';
import { podsKind } from '../../kinds/core/pods';
import { cpuText, memoryText } from '../../features/metrics/columns';
import { usePodMetrics } from '../../features/metrics/useMetrics';
import { formatAge } from '../../lib/age';
import { getArray, getString } from '../../lib/path';
import { parseQuantity } from '../../lib/quantity';
import { resourcePath } from '../../lib/paths';
import type { K8sObject } from '../../state/live';
import { kindLook, SEVERITY } from './icons';
import './next.css';

export const toneColour = (t: Severity) => `var(--kl-status-${t})`;

/** An icon on a tint of its colour. */
export function Badge({ icon: I, colour, size = 32 }: { icon: Icon; colour: string; size?: number }) {
  return (
    <span className="nx-badge" style={{ color: colour, width: size, height: size }} aria-hidden>
      <I size={Math.round(size * 0.56)} stroke={1.75} />
    </span>
  );
}
export function KindBadge({ kind, size }: { kind: string; size?: number }) {
  const { Icon: I, colour } = kindLook(kind);
  return <Badge icon={I} colour={colour} size={size} />;
}

export interface TileProps {
  icon: Icon;
  label: string;
  value: ReactNode;
  /** After the value, smaller: a unit or what it is out of. */
  of?: ReactNode;
  sub?: ReactNode;
  tone?: Severity | undefined;
  colour?: string;
  to?: string;
  /** A line along the bottom of the tile, without scale: only its shape. */
  trend?: number[] | undefined;
}

/** One number that matters, with its icon, in a status colour when it needs attention. */
export function Tile({ icon, label, value, of, sub, tone, colour, to, trend }: TileProps) {
  const c = tone && tone !== 'ok' && tone !== 'unknown' ? toneColour(tone) : (colour ?? 'var(--series-1)');
  const alert = tone === 'error' || tone === 'warning';
  const inside = (
    <>
      <span className="nx-tile-head">
        <Badge icon={icon} colour={tone === 'ok' ? toneColour('ok') : c} size={28} />
        <span className="nx-tile-label">{label}</span>
      </span>
      <span className="nx-tile-value" style={alert ? { color: c } : undefined}>
        {value}
        {of !== undefined && <small> {of}</small>}
      </span>
      {sub !== undefined && <span className="nx-tile-sub">{sub}</span>}
      {trend && trend.length > 1 && <Trend values={trend} colour={c} />}
    </>
  );
  return to ? (
    <Link to={to} className="nx-tile" data-tone={alert ? tone : undefined}>
      {inside}
    </Link>
  ) : (
    <div className="nx-tile" data-tone={alert ? tone : undefined}>
      {inside}
    </div>
  );
}

function Trend({ values, colour }: { values: number[]; colour: string }) {
  const max = Math.max(...values);
  const min = Math.min(...values) * 0.8;
  const at = values.map(
    (v, i) =>
      `${((i / (values.length - 1)) * 100).toFixed(2)},${(24 - ((v - min) / (max - min || 1)) * 22).toFixed(2)}`,
  );
  return (
    <svg className="nx-trend" viewBox="0 0 100 25" preserveAspectRatio="none" aria-hidden>
      <path d={`M${at.join('L')}L100,25L0,25Z`} fill={colour} fillOpacity={0.13} />
      <path
        d={`M${at.join('L')}`}
        fill="none"
        stroke={colour}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export const Tiles = ({ children }: { children: ReactNode }) => <div className="nx-tiles">{children}</div>;

/** A card with a title, its icon and room for controls or a link on the right. */
export function Panel({
  title,
  icon: I,
  note,
  actions,
  span,
  flush,
  children,
}: {
  title: string;
  icon?: Icon;
  note?: ReactNode;
  actions?: ReactNode;
  /** Columns of the dashboard's twelve. */
  span?: number;
  /** The content reaches the edges, for rows. */
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="nx-panel"
      data-flush={flush || undefined}
      style={span ? { gridColumn: `span ${span}` } : undefined}
    >
      <header>
        {I && <I size={16} stroke={1.75} aria-hidden />}
        <h3>{title}</h3>
        {note !== undefined && <span className="nx-note">{note}</span>}
        {actions !== undefined && <div className="nx-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** Used of a total as a bar: amber from 75%, red from 90%. */
export function Meter({
  label,
  used,
  total,
  text,
  colour = 'var(--series-1)',
  relative,
}: {
  label: string;
  used: number;
  total: number;
  text?: string;
  colour?: string;
  /** Compared with the largest of its neighbours, which is not a limit: it never turns amber. */
  relative?: boolean;
}) {
  const share = total > 0 ? used / total : 0;
  const fill = relative
    ? colour
    : share >= 0.9
      ? toneColour('error')
      : share >= 0.75
        ? toneColour('warning')
        : colour;
  const percent = Math.round(share * 100);
  return (
    <span className="nx-meter">
      <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <i style={{ width: `${Math.min(100, percent)}%`, background: fill }} />
      </span>
      <span className="nx-meter-text">{text ?? `${percent}%`}</span>
    </span>
  );
}

export interface Part {
  label: string;
  value: number;
  colour: string;
  to?: string;
}

/** Parts of a whole as a ring, with the total in its middle and the parts named beside it. */
export function Ring({
  label,
  parts,
  total,
  unit,
  size = 132,
}: {
  label: string;
  parts: Part[];
  total?: ReactNode;
  unit?: string;
  size?: number;
}) {
  const sum = parts.reduce((s, p) => s + p.value, 0);
  const r = 40;
  const round = 2 * Math.PI * r;
  const shown = parts.filter((p) => p.value > 0);
  let from = 0;
  return (
    <div className="nx-ring">
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        role="img"
        aria-label={`${label}: ${shown.map((p) => `${p.value} ${p.label}`).join(', ')}`}
      >
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="11" className="nx-ring-track" />
        {shown.map((p) => {
          const length = (p.value / sum) * round;
          const gap = shown.length > 1 ? 1.6 : 0;
          const at = from;
          from += length;
          return (
            <circle
              key={p.label}
              cx="50"
              cy="50"
              r={r}
              fill="none"
              strokeWidth="11"
              stroke={p.colour}
              strokeDasharray={`${Math.max(0.5, length - gap)} ${round}`}
              strokeDashoffset={-at}
              transform="rotate(-90 50 50)"
            >
              <title>{`${p.label}: ${p.value}`}</title>
            </circle>
          );
        })}
        <text x="50" y={unit ? 50 : 56} textAnchor="middle" className="nx-ring-total">
          {total ?? sum}
        </text>
        {unit && (
          <text x="50" y="64" textAnchor="middle" className="nx-ring-unit">
            {unit}
          </text>
        )}
      </svg>
      <ul>
        {parts.map((p) => (
          <li key={p.label} data-none={p.value === 0 || undefined}>
            <i style={{ background: p.colour }} />
            {p.to ? <Link to={p.to}>{p.label}</Link> : <span>{p.label}</span>}
            <b>{p.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A status as a tinted pill with an icon. */
export function Pill({ status }: { status: Status }) {
  const { Icon: I, label } = SEVERITY[status.severity];
  return (
    <span className="nx-pill" style={{ color: toneColour(status.severity) }}>
      <I size={13} stroke={2} role="img" aria-label={label} />
      {status.text}
    </span>
  );
}

export const podStatusOf = (p: K8sObject): Status =>
  podsKind.status?.(p) ?? { text: '', severity: 'unknown' };

/** Colours of pod states, in the order they are stacked. */
export function podParts(pods: K8sObject[]): Part[] {
  const count = (s: Severity) => pods.filter((p) => podStatusOf(p).severity === s).length;
  return [
    { label: 'Running', value: count('ok'), colour: toneColour('ok') },
    { label: 'Pending', value: count('pending') + count('warning'), colour: toneColour('warning') },
    { label: 'Failing', value: count('error'), colour: toneColour('error') },
    ...(count('unknown') > 0
      ? [{ label: 'Unknown', value: count('unknown'), colour: toneColour('unknown') }]
      : []),
  ];
}

/** The memory a pod may use, when each of its containers has a limit. */
export function memoryLimit(pod: K8sObject): number | undefined {
  const limits = getArray(pod, 'spec.containers').map((c) =>
    parseQuantity(getString(c, 'resources.limits.memory')),
  );
  return limits.length > 0 && limits.every(Number.isFinite) ? limits.reduce((a, b) => a + b, 0) : undefined;
}

/** Pods, one per row: status, where it runs, what it uses. */
export function PodRows({
  cluster,
  pods,
  now,
  title = 'Pods',
  icon,
}: {
  cluster: string;
  pods: K8sObject[];
  now: number;
  title?: string;
  icon?: Icon;
}) {
  const spaces = new Set(pods.map((p) => getString(p, 'metadata.namespace')));
  const metrics = usePodMetrics(cluster, spaces.size === 1 ? ([...spaces][0] ?? '') : '', pods.length > 0);
  const used = pods.map((p) =>
    metrics.byKey.get(`${getString(p, 'metadata.namespace')}/${getString(p, 'metadata.name')}`),
  );
  const most = Math.max(1, ...used.map((u) => u?.memoryBytes ?? 0));
  const busiest = Math.max(1, ...used.map((u) => u?.cpuMillicores ?? 0));
  return (
    <Panel title={title} icon={icon ?? kindLook('Pod').Icon} note={pods.length} flush>
      {pods.length === 0 ? (
        <p className="nx-empty">None right now.</p>
      ) : (
        <table className="nx-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th>CPU</th>
              <th>Memory</th>
              <th>Age</th>
            </tr>
          </thead>
          <tbody>
            {pods.map((p, i) => {
              const u = used[i];
              const name = getString(p, 'metadata.name');
              return (
                <tr key={getString(p, 'metadata.uid')}>
                  <td>
                    <Link
                      to={resourcePath({
                        cluster,
                        namespace: getString(p, 'metadata.namespace'),
                        group: '',
                        kind: 'Pod',
                        name,
                      })}
                    >
                      {name}
                    </Link>
                  </td>
                  <td>
                    <Pill status={podStatusOf(p)} />
                  </td>
                  <td>
                    {u ? (
                      <Meter
                        label={`CPU of ${name}`}
                        used={u.cpuMillicores}
                        total={busiest}
                        relative
                        text={cpuText(u.cpuMillicores)}
                      />
                    ) : (
                      '–'
                    )}
                  </td>
                  <td>
                    {u ? (
                      <Meter
                        label={`Memory of ${name}`}
                        used={u.memoryBytes}
                        total={memoryLimit(p) ?? most}
                        relative={memoryLimit(p) === undefined}
                        text={memoryText(u.memoryBytes)}
                        colour="var(--series-3)"
                      />
                    ) : (
                      '–'
                    )}
                  </td>
                  <td>{formatAge(getString(p, 'metadata.creationTimestamp'), now)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

const BAD_WHEN_TRUE = /Pressure$|Unavailable$|Failed$|Failure$|Stalled$|Fallback$|Paused$|Suspended$/;
/** The conditions of an object, each with the colour of what it means. */
export function ConditionList({ object, now, icon }: { object: K8sObject; now: number; icon: Icon }) {
  const list = getArray(object, 'status.conditions');
  if (list.length === 0) return null;
  return (
    <Panel title="Conditions" icon={icon} flush>
      <ul className="nx-rows">
        {list.map((c) => {
          const type = getString(c, 'type');
          const is = getString(c, 'status');
          const good = BAD_WHEN_TRUE.test(type) ? is === 'False' : is === 'True';
          const tone: Severity =
            is === 'Unknown' ? 'unknown' : good ? 'ok' : type === 'Active' ? 'unknown' : 'error';
          const { Icon: I, label } = SEVERITY[tone];
          const message = getString(c, 'message');
          return (
            <li key={type}>
              <I size={17} stroke={1.75} color={toneColour(tone)} role="img" aria-label={label} />
              <span className="nx-grow">
                <strong>{type}</strong>{' '}
                <span className="kl-dim">{`${is}${getString(c, 'reason') && getString(c, 'reason') !== type ? ` · ${getString(c, 'reason')}` : ''}`}</span>
                {message && <span className="kl-sub">{message}</span>}
              </span>
              <span className="kl-dim">{formatAge(getString(c, 'lastTransitionTime'), now)}</span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
