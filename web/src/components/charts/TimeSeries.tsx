import { useElementSize } from '@mantine/hooks';
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { create } from 'zustand';
import './charts.css';

export interface Line {
  name: string;
  /** One per time of the chart; null where there was nothing to measure. */
  values: readonly (number | null)[];
}

/** The moment under the pointer and the part zoomed into, shared by all charts, so they are read side by side. */
const useCharts = create<{
  at?: number;
  zoom?: readonly [number, number];
  point: (at: number | undefined) => void;
  zoomTo: (zoom: readonly [number, number] | undefined) => void;
}>((set) => ({ point: (at) => set({ at }), zoomTo: (zoom) => set({ zoom, at: undefined }) }));

const LEFT = 52;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 22;
const SLOTS = 8;

/** Clean steps: 1, 2 or 5 times a power of ten, or of two for bytes. */
export function ticks(max: number, binary: boolean): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const unit = binary ? 1024 ** Math.floor(Math.log2(raw) / 10) : 10 ** Math.floor(Math.log10(raw));
  const nice = binary
    ? [1, 2, 4, 5, 8, 10, 16, 20, 32, 50, 64, 100, 128, 200, 256, 512, 1024]
    : [1, 2, 2.5, 5, 10];
  const step = unit * (nice.find((n) => n * unit >= raw) ?? 10);
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) => i * step);
}

const STEPS = [60, 300, 600, 900, 1800, 3600, 7200, 10_800, 14_400, 21_600];
const clock = (s: number, seconds = false) =>
  new Date(s * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds && { second: '2-digit' }),
    hour12: false,
  });

export const slot = (i: number) => (i < SLOTS ? `var(--series-${i + 1})` : 'var(--series-other)');

/**
 * Lines over time, stacked as areas when they add up to something. Pointing at it reads every line at that moment,
 * on all charts of the page; dragging zooms all of them; a name of the legend shows that line alone.
 */
export function TimeSeries({
  label,
  times: allTimes,
  lines: all,
  others,
  format,
  stacked = false,
  bytes = false,
  height = 190,
  limits = [],
  colour,
}: {
  label: string;
  /** Unix seconds, evenly spaced, oldest first. */
  times: readonly number[];
  /** At most as many as there are colours. */
  lines: readonly Line[];
  /** The lines beyond those, added up; drawn in grey. */
  others?: { count: number; values: readonly (number | null)[] } | undefined;
  format: (v: number) => string;
  stacked?: boolean;
  bytes?: boolean;
  height?: number;
  /** Values to compare with, such as a request or a limit. */
  limits?: { name: string; value: number }[];
  /** The colour of a chart of one line. */
  colour?: string;
}) {
  const id = useId();
  const { ref, width } = useElementSize<HTMLDivElement>();
  const { at, zoom, point, zoomTo } = useCharts();
  const [alone, setAlone] = useState<string>();
  const [drag, setDrag] = useState<readonly [number, number]>();
  // The zoom is for the charts of one page.
  useEffect(() => () => zoomTo(undefined), [zoomTo]);
  const { times, lines } = useMemo(() => {
    const keep = allTimes.map((t) => !zoom || (t >= zoom[0] && t <= zoom[1]));
    const cut = keep.filter(Boolean).length > 1;
    const part = <T,>(list: readonly T[]) => (cut ? list.filter((_, i) => keep[i]) : [...list]);
    return {
      times: part(allTimes),
      lines: [
        ...all.map((l, i) => ({
          name: l.name,
          colour: (all.length === 1 && colour) || slot(i),
          values: part(l.values),
        })),
        ...(others
          ? [{ name: `${others.count} others`, colour: slot(SLOTS), values: part(others.values) }]
          : []),
      ],
    };
  }, [allTimes, all, others, zoom, colour]);
  const shown = lines.some((l) => l.name === alone) ? lines.filter((l) => l.name === alone) : lines;

  const [t0, t1] = [times[0] ?? 0, times.at(-1) ?? 1];
  const plotW = Math.max(1, width - LEFT - RIGHT);
  const plotH = height - TOP - BOTTOM;
  // Each line with the sum of the lines under it.
  const under = times.map(() => 0);
  const drawn = shown.map((l) => {
    const band = l.values.map((v, i) => {
      const low = stacked ? (under[i] ?? 0) : 0;
      if (stacked) under[i] = low + (v ?? 0);
      return { low, high: low + (v ?? 0), there: v !== null };
    });
    return { ...l, band };
  });
  const top = Math.max(0, ...drawn.flatMap((l) => l.band.map((b) => b.high)));
  // A limit far above the lines would flatten them; it is named below the chart all the same.
  const near = limits.filter((l) => l.value <= top * 2.5);
  const grid = ticks(Math.max(top * 1.04, ...near.map((l) => l.value * 1.04)), bytes);
  const max = grid.at(-1) ?? 1;
  const x = (t: number) => LEFT + ((t - t0) / Math.max(1, t1 - t0)) * plotW;
  const y = (v: number) => TOP + plotH - (v / max) * plotH;
  const px = (n: number) => n.toFixed(1);
  const step = STEPS.find((s) => (t1 - t0) / s <= Math.max(2, plotW / 90)) ?? 43_200;
  const offset = new Date(t0 * 1000).getTimezoneOffset() * 60;
  const first = Math.ceil((t0 - offset) / step) * step + offset;
  const hours = Array.from(
    { length: Math.max(0, Math.floor((t1 - first) / step) + 1) },
    (_, i) => first + i * step,
  );

  const index = at === undefined || at < t0 || at > t1 ? undefined : nearest(times, at);
  const moment = index === undefined ? undefined : times[index];
  const timeAt = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(t1, Math.max(t0, t0 + ((e.clientX - box.left - LEFT) / plotW) * (t1 - t0)));
  };
  const onKey = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (by === 0) return;
    e.preventDefault();
    point(times[Math.min(times.length - 1, Math.max(0, (index ?? times.length - 1) + by))]);
  };
  const read = drawn.map((l) => ({ name: l.name, colour: l.colour, value: l.values[index ?? -1] ?? null }));

  const text = (v: number | null) => (v === null ? '–' : format(v));

  return (
    <div className="chart">
      <div ref={ref} className="chart-plot" style={{ height }}>
        {width > 0 && times.length > 1 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={0}
            onKeyDown={onKey}
            onBlur={() => point(undefined)}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag([timeAt(e), timeAt(e)]);
            }}
            onPointerMove={(e) => {
              const t = timeAt(e);
              point(t);
              if (drag) setDrag([drag[0], t]);
            }}
            onPointerUp={() => {
              if (drag && Math.abs(x(drag[1]) - x(drag[0])) > 12)
                zoomTo([Math.min(...drag), Math.max(...drag)]);
              setDrag(undefined);
            }}
            onPointerLeave={() => point(undefined)}
            onDoubleClick={() => zoomTo(undefined)}
          >
            <defs>
              {drawn.map((l, i) => (
                <linearGradient key={l.name} id={`${id}-${i}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={l.colour} stopOpacity={stacked ? 0.5 : 0.3} />
                  <stop offset="1" stopColor={l.colour} stopOpacity={stacked ? 0.14 : 0.01} />
                </linearGradient>
              ))}
            </defs>
            {grid.map((v) => (
              <g key={v}>
                <line className="chart-grid" x1={LEFT} x2={width - RIGHT} y1={y(v)} y2={y(v)} />
                <text className="chart-tick" x={LEFT - 8} y={y(v)} dy="0.32em" textAnchor="end">
                  {v === 0 ? '0' : format(v)}
                </text>
              </g>
            ))}
            {hours.map((t) => (
              <text
                key={t}
                className="chart-tick"
                x={x(t)}
                y={height - 5}
                textAnchor={x(t) < LEFT + 18 ? 'start' : x(t) > width - 28 ? 'end' : 'middle'}
              >
                {clock(t)}
              </text>
            ))}
            {[...drawn].reverse().map((l) => (
              <g key={l.name}>
                {runs(l.band).map((run) => {
                  const line = run.map((i) => `${px(x(times[i] ?? 0))},${px(y(l.band[i]?.high ?? 0))}`);
                  const back = run
                    .map((i) => `${px(x(times[i] ?? 0))},${px(y(l.band[i]?.low ?? 0))}`)
                    .reverse();
                  return (
                    <g key={run[0]}>
                      {(stacked || drawn.length < 3) && (
                        <path
                          d={`M${line.join('L')}L${back.join('L')}Z`}
                          fill={`url(#${id}-${drawn.indexOf(l)})`}
                        />
                      )}
                      <path className="chart-line" d={`M${line.join('L')}`} stroke={l.colour} />
                    </g>
                  );
                })}
              </g>
            ))}
            {near.map((l) => (
              <g key={l.name}>
                <line className="chart-limit" x1={LEFT} x2={width - RIGHT} y1={y(l.value)} y2={y(l.value)} />
                <text className="chart-limit-name" x={width - RIGHT - 4} y={y(l.value) - 5} textAnchor="end">
                  {`${l.name} ${format(l.value)}`}
                </text>
              </g>
            ))}
            {drag && (
              <rect
                className="chart-drag"
                x={Math.min(x(drag[0]), x(drag[1]))}
                width={Math.abs(x(drag[1]) - x(drag[0]))}
                y={TOP}
                height={plotH}
              />
            )}
            {index !== undefined && moment !== undefined && (
              <g pointerEvents="none">
                <line className="chart-cross" x1={x(moment)} x2={x(moment)} y1={TOP} y2={TOP + plotH} />
                {drawn
                  .filter((l) => l.band[index]?.there)
                  .map((l) => (
                    <circle
                      key={l.name}
                      className="chart-dot"
                      cx={x(moment)}
                      cy={y(l.band[index]?.high ?? 0)}
                      r={4}
                      fill={l.colour}
                    />
                  ))}
              </g>
            )}
          </svg>
        )}
        {moment !== undefined && !drag && (
          <div
            className="chart-tip"
            style={x(moment) > width / 2 ? { right: width - x(moment) + 14 } : { left: x(moment) + 14 }}
          >
            <strong>{clock(moment, true)}</strong>
            <ul>
              {[...read]
                .sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
                .map((r) => (
                  <li key={r.name}>
                    <i style={{ background: r.colour }} />
                    <span>{r.name}</span>
                    <b>{text(r.value)}</b>
                  </li>
                ))}
              {stacked && read.length > 1 && (
                <li className="chart-total">
                  <i />
                  <span>Total</span>
                  <b>{format(read.reduce((s, r) => s + (r.value ?? 0), 0))}</b>
                </li>
              )}
            </ul>
          </div>
        )}
        {zoom && (
          <button type="button" className="chart-reset" onClick={() => zoomTo(undefined)}>
            Reset zoom
          </button>
        )}
      </div>
      <table className="chart-legend" aria-label={`${label}: values`}>
        <thead>
          <tr>
            <th />
            <th>Mean</th>
            <th>Max</th>
            <th>Now</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const values = l.values.filter((v) => v !== null);
            return (
              <tr key={l.name} data-off={(alone !== undefined && alone !== l.name) || undefined}>
                <th scope="row">
                  <button
                    type="button"
                    aria-pressed={alone === l.name}
                    title={l.name}
                    onClick={() => setAlone(alone === l.name ? undefined : l.name)}
                  >
                    <i style={{ background: l.colour }} />
                    <span>{l.name}</span>
                  </button>
                </th>
                <td>{text(values.length > 0 ? values.reduce((s, v) => s + v, 0) / values.length : null)}</td>
                <td>{text(values.length > 0 ? Math.max(...values) : null)}</td>
                <td>{text(l.values.at(-1) ?? null)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The stretches of a line without a gap, as positions. */
export function runs(band: readonly { there: boolean }[]): number[][] {
  const out: number[][] = [];
  band.forEach((b, i) => {
    if (!b.there) return;
    const last = out.at(-1);
    if (last && last.at(-1) === i - 1) last.push(i);
    else out.push([i]);
  });
  return out;
}

function nearest(times: number[], at: number): number {
  let best = 0;
  times.forEach((t, i) => {
    if (Math.abs(t - at) < Math.abs((times[best] ?? 0) - at)) best = i;
  });
  return best;
}
