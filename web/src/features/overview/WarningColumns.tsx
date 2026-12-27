import { useElementSize } from '@mantine/hooks';
import { useState } from 'react';
import { eventTime } from '../../lib/events';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { slot } from '../../components/charts/TimeSeries';

const BUCKET = 5 * 60_000;
const COUNT = 12;
const H = 150;
/** As many as there are colours; the rarest are added up. */
const MAX_REASONS = 8;
const OTHERS = 'Others';
const time = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** The warnings of the last hour per five minutes, stacked by reason. */
export function WarningColumns({ events, now }: { events: K8sObject[]; now: number }) {
  const { ref, width } = useElementSize<HTMLDivElement>();
  const [over, setOver] = useState<number>();
  const start = Math.floor(now / BUCKET) * BUCKET - (COUNT - 1) * BUCKET;
  const seen = events
    .filter((e) => getString(e, 'type') === 'Warning')
    .map((e) => ({
      reason: getString(e, 'reason'),
      bucket: Math.floor((Date.parse(eventTime(e)) - start) / BUCKET),
    }))
    .filter((e) => e.bucket >= 0 && e.bucket < COUNT);
  const often = [...new Set(seen.map((e) => e.reason))];
  if (often.length > MAX_REASONS) {
    const count = (r: string) => seen.filter((e) => e.reason === r).length;
    const kept = new Set(often.sort((a, b) => count(b) - count(a)).slice(0, MAX_REASONS - 1));
    for (const e of seen) if (!kept.has(e.reason)) e.reason = OTHERS;
  }
  const of = (reason: string) => seen.filter((e) => e.reason === reason).length;
  const reasons = [...new Set(seen.map((e) => e.reason))].sort(
    (a, b) => Number(a === OTHERS) - Number(b === OTHERS) || of(b) - of(a) || a.localeCompare(b),
  );
  if (reasons.length === 0) return <p className="kl-dim">No warnings in the last hour.</p>;
  const buckets = Array.from({ length: COUNT }, (_, i) =>
    reasons.map((r) => seen.filter((e) => e.bucket === i && e.reason === r).length),
  );
  const max = Math.max(4, ...buckets.map((b) => b.reduce((s, n) => s + n, 0)));
  const plot = H - 22;
  const slotW = Math.max(1, (width - 26) / COUNT);
  const barW = Math.min(24, slotW * 0.66);
  const y = (n: number) => plot - (n / max) * (plot - 8);
  return (
    <div className="dash-columns chart">
      <div ref={ref} className="chart-plot" style={{ height: H }}>
        {width > 0 && (
          <svg
            width={width}
            height={H}
            role="img"
            aria-label="Warnings per five minutes"
            onPointerLeave={() => setOver(undefined)}
            style={{ cursor: 'default' }}
          >
            {[0, Math.round(max / 2), max].map((n) => (
              <g key={n}>
                <line className="chart-grid" x1={26} x2={width} y1={y(n)} y2={y(n)} />
                <text className="chart-tick" x={18} y={y(n)} dy="0.32em" textAnchor="end">
                  {n}
                </text>
              </g>
            ))}
            {buckets.map((b, i) => {
              let sum = 0;
              const left = 26 + i * slotW + (slotW - barW) / 2;
              return (
                <g
                  key={i}
                  onPointerEnter={() => setOver(i)}
                  opacity={over === undefined || over === i ? 1 : 0.45}
                >
                  <rect x={26 + i * slotW} width={slotW} y={0} height={plot} fill="transparent" />
                  {b.map((n, r) => {
                    if (n === 0) return null;
                    const bottom = y(sum) - (sum > 0 ? 2 : 0);
                    sum += n;
                    return (
                      <rect
                        key={r}
                        x={left}
                        width={barW}
                        y={y(sum)}
                        height={Math.max(1, bottom - y(sum))}
                        rx={2}
                        fill={slot(r)}
                      />
                    );
                  })}
                  {i % 3 === 0 && (
                    <text className="chart-tick" x={left + barW / 2} y={H - 5} textAnchor="middle">
                      {time(start + i * BUCKET)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {over !== undefined && (buckets[over]?.some((n) => n > 0) ?? false) && (
          <div
            className="chart-tip"
            style={
              over > COUNT / 2
                ? { right: width - 26 - over * slotW + 6 }
                : { left: 26 + (over + 1) * slotW + 6 }
            }
          >
            <strong>{`${time(start + over * BUCKET)} – ${time(start + (over + 1) * BUCKET)}`}</strong>
            <ul>
              {reasons.map(
                (r, i) =>
                  (buckets[over]?.[i] ?? 0) > 0 && (
                    <li key={r}>
                      <i style={{ background: slot(i) }} />
                      <span>{r}</span>
                      <b>{buckets[over]?.[i]}</b>
                    </li>
                  ),
              )}
            </ul>
          </div>
        )}
      </div>
      <ul className="dash-key">
        {reasons.map((r, i) => (
          <li key={r}>
            <i style={{ background: slot(i) }} />
            {r} <b>{of(r)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
