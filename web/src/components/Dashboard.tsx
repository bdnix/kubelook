import type { Icon } from '@tabler/icons-react';
import type { ReactNode, Ref } from 'react';
import { Link } from 'react-router';
import { kindLook } from '../kinds/icons';
import type { Severity, Status } from '../kinds/types';
import { SEVERITY } from './StatusBadge';
import './dashboard.css';

// What dashboards and overviews are made of: tiles for the numbers that matter, panels, meters, rings and pills.

export const toneColour = (t: Severity) => `var(--kl-status-${t})`;

/** An icon on a tint of its colour. */
export function IconBadge({ icon: I, colour, size = 32 }: { icon: Icon; colour: string; size?: number }) {
  return (
    <span className="dash-badge" style={{ color: colour, width: size, height: size }} aria-hidden>
      <I size={Math.round(size * 0.56)} stroke={1.75} />
    </span>
  );
}
export function KindBadge({ kind, size }: { kind: string; size?: number }) {
  const { Icon: I, colour } = kindLook(kind);
  return <IconBadge icon={I} colour={colour} size={size} />;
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
      <span className="dash-tile-head">
        <IconBadge icon={icon} colour={tone === 'ok' ? toneColour('ok') : c} size={28} />
        <span className="dash-tile-label">{label}</span>
      </span>
      <span className="dash-tile-value" style={alert ? { color: c } : undefined}>
        {value}
        {of !== undefined && <small> {of}</small>}
      </span>
      {sub !== undefined && <span className="dash-tile-sub">{sub}</span>}
      {trend && trend.length > 1 && <Trend values={trend} colour={c} />}
    </>
  );
  return to ? (
    <Link to={to} className="dash-tile" data-tone={alert ? tone : undefined}>
      {inside}
    </Link>
  ) : (
    <div className="dash-tile" data-tone={alert ? tone : undefined}>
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
    <svg className="dash-trend" viewBox="0 0 100 25" preserveAspectRatio="none" aria-hidden>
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

export const Tiles = ({ ref, children }: { ref?: Ref<HTMLDivElement>; children: ReactNode }) => (
  <div ref={ref} className="dash-tiles">
    {children}
  </div>
);

/** A card with a title, its icon and room for controls or a link on the right. */
export function Panel({
  title,
  icon: I,
  note,
  actions,
  span,
  flush,
  ref,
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
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section
      ref={ref}
      aria-label={title}
      className="dash-panel"
      data-flush={flush || undefined}
      style={span ? { gridColumn: `span ${span}` } : undefined}
    >
      <header>
        {I && <I size={16} stroke={1.75} aria-hidden />}
        <h3>{title}</h3>
        {note !== undefined && <span className="dash-note">{note}</span>}
        {actions !== undefined && <div className="dash-actions">{actions}</div>}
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
    <span className="dash-meter">
      <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <i style={{ width: `${Math.min(100, percent)}%`, background: fill }} />
      </span>
      <span className="dash-meter-text">{text ?? `${percent}%`}</span>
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
    <div className="dash-ring">
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        role="img"
        aria-label={`${label}: ${shown.map((p) => `${p.value} ${p.label}`).join(', ')}`}
      >
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="11" className="dash-ring-track" />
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
        <text x="50" y={unit ? 50 : 56} textAnchor="middle" className="dash-ring-total">
          {total ?? sum}
        </text>
        {unit && (
          <text x="50" y="64" textAnchor="middle" className="dash-ring-unit">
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
    <span className="dash-pill" style={{ color: toneColour(status.severity) }}>
      <I size={13} stroke={2} role="img" aria-label={label} />
      {status.text}
    </span>
  );
}
