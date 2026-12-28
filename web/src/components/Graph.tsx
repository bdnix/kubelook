import { IconAlertTriangleFilled, IconFocusCentered, IconMinus, IconPlus } from '@tabler/icons-react';
import { IconButton } from './Button';
import './graph.css';
import { kindLook } from '../kinds/icons';
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import { layeredLayout, type Point } from '../lib/layeredLayout';

export type GraphStatus = 'ok' | 'warning' | 'error' | 'unknown';

export interface GraphNode {
  id: string;
  kind: string;
  name: string;
  status: GraphStatus;
  /** Lines shown while the node is hovered or focused. */
  facts?: string[];
  /** Replaces the status in the accessible name; empty leaves the status out. */
  statusText?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
}

const STATUS_TEXT: Record<GraphStatus, string> = {
  ok: 'ready',
  warning: 'in progress',
  error: 'failed',
  unknown: 'unknown',
};
function nodeLabel(n: GraphNode): string {
  const status = n.statusText ?? STATUS_TEXT[n.status];
  return status === '' ? `${n.kind} ${n.name}` : `${n.kind} ${n.name}, ${status}`;
}

function Mark({ kind }: { kind: string }) {
  const { Icon, colour } = kindLook(kind);
  return (
    <g transform={`translate(${-NODE_W / 2 + 8} -13)`} style={{ color: colour }}>
      <rect className="graph-mark" width={26} height={26} rx={6} />
      <Icon x={5} y={5} size={16} stroke={1.75} aria-hidden />
    </g>
  );
}

/** A curve from the side of one box to the facing side of the other. */
function edgePath(a: Point, b: Point): string {
  const side = b.x >= a.x ? NODE_W / 2 : -NODE_W / 2;
  const [from, to] = [a.x + side, b.x - side];
  const middle = (from + to) / 2;
  return `M${from} ${a.y}C${middle} ${a.y} ${middle} ${b.y} ${to} ${b.y}`;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.1;
const ZOOM_BUTTON = 1.25;
const DRAG_THRESHOLD = 4;
const MARGIN = 24;
const WIDTH = 900;
const HEIGHT = 500;
const NODE_W = 172;
const NODE_H = 42;
/** Longer names lose their middle, as pods differ at the end; the accessible name and the facts keep them whole. */
const MAX_NAME = 19;

export interface GraphProps {
  label: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  onOpen: (node: GraphNode) => void;
}

interface Drag {
  kind: 'pan' | 'node';
  id?: string;
  startX: number;
  startY: number;
  moved: boolean;
}

/**
 * A graph drawn as SVG with a deterministic layout. The wheel zooms, dragging the background pans, dragging a node
 * moves it. Nodes are buttons: click, Enter or Space opens them; hovering or focusing one shows its facts.
 */
export function Graph({ label, nodes, edges, onOpen }: GraphProps) {
  const layout = useMemo(
    () =>
      layeredLayout(
        nodes.map((n) => ({ id: n.id })),
        edges.map((e) => ({ source: e.from, target: e.to })),
      ),
    [nodes, edges],
  );
  // The whole graph in view, but a small one is not blown up. Dragging a node leaves the frame alone.
  const box = useMemo(() => {
    const points = [...layout.values()];
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    const span = (v: number[], size: number, min: number) => {
      const [low, high] = [Math.min(...v) - size, Math.max(...v) + size];
      const length = Math.max(min, high - low);
      return [(low + high - length) / 2, length] as const;
    };
    const [x, width] = span(xs, NODE_W / 2 + MARGIN, WIDTH);
    const [y, height] = span(ys, NODE_H / 2 + MARGIN, HEIGHT);
    return { x, y, width, height };
  }, [layout]);
  const svg = useRef<SVGSVGElement>(null);
  const [moved, setMoved] = useState<Record<string, Point>>({});
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string>();
  const drag = useRef<Drag | undefined>(undefined);
  const justDragged = useRef(false);
  const at = (id: string): Point => moved[id] ?? layout.get(id) ?? { x: 0, y: 0 };

  if (nodes.length === 0) return <p className="kl-dim">Nothing to show.</p>;

  const zoom = (factor: number) =>
    setView((v) => ({ ...v, k: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((v.k * factor).toFixed(4)))) }));
  const onWheel = (e: WheelEvent) => zoom(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
  const onPointerDown = (e: PointerEvent, id?: string) => {
    e.stopPropagation();
    drag.current = { kind: id ? 'node' : 'pan', id, startX: e.clientX, startY: e.clientY, moved: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    // A pixel on the screen is this much of the drawing.
    const shown = svg.current?.getBoundingClientRect();
    const unit = shown?.width ? Math.max(box.width / shown.width, box.height / shown.height) : 1;
    const dx = (e.clientX - d.startX) * unit;
    const dy = (e.clientY - d.startY) * unit;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.moved = true;
    d.startX = e.clientX;
    d.startY = e.clientY;
    if (d.kind === 'pan') setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    else if (d.id) {
      const id = d.id;
      setMoved((m) => {
        const p = m[id] ?? layout.get(id) ?? { x: 0, y: 0 };
        return { ...m, [id]: { x: p.x + dx / view.k, y: p.y + dy / view.k } };
      });
    }
  };
  const onPointerUp = () => {
    justDragged.current = drag.current?.moved ?? false;
    drag.current = undefined;
  };
  const open = (n: GraphNode) => {
    if (justDragged.current) {
      justDragged.current = false;
      return;
    }
    onOpen(n);
  };
  const onKey = (e: KeyboardEvent, n: GraphNode) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(n);
    }
  };
  const hovered = nodes.find((n) => n.id === hover);

  return (
    <div className="graph">
      <div className="graph-zoom">
        <IconButton
          kind="secondary"
          label="Zoom in"
          icon={<IconPlus size={16} />}
          onClick={() => zoom(ZOOM_BUTTON)}
        />
        <IconButton
          kind="secondary"
          label="Zoom out"
          icon={<IconMinus size={16} />}
          onClick={() => zoom(1 / ZOOM_BUTTON)}
        />
        <IconButton
          kind="secondary"
          label="Reset the view"
          icon={<IconFocusCentered size={16} />}
          onClick={() => setView({ x: 0, y: 0, k: 1 })}
        />
      </div>
      <svg
        ref={svg}
        role="img"
        aria-label={label}
        viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
        width="100%"
        height={HEIGHT}
        onWheel={onWheel}
        onPointerDown={(e) => onPointerDown(e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <g data-testid="graph-content" transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {edges.map((e) => {
            const a = at(e.from);
            const b = at(e.to);
            return (
              <path
                key={`${e.from}>${e.to}`}
                className="graph-edge"
                data-on={(hover !== undefined && (e.from === hover || e.to === hover)) || undefined}
                data-off={(hover !== undefined && e.from !== hover && e.to !== hover) || undefined}
                d={edgePath(a, b)}
              />
            );
          })}
          {nodes.map((n) => {
            const p = at(n.id);
            return (
              <g
                key={n.id}
                role="button"
                tabIndex={0}
                aria-label={nodeLabel(n)}
                transform={`translate(${p.x} ${p.y})`}
                className={`graph-node graph-${n.status}`}
                onPointerDown={(e) => onPointerDown(e, n.id)}
                onClick={() => open(n)}
                onKeyDown={(e) => onKey(e, n)}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(undefined)}
                onFocus={() => setHover(n.id)}
                onBlur={() => setHover(undefined)}
              >
                <rect x={-NODE_W / 2} y={-NODE_H / 2} width={NODE_W} height={NODE_H} rx={8} />
                <Mark kind={n.kind} />
                <text x={-NODE_W / 2 + 42} y={-4} fontSize={10}>
                  {n.kind}
                </text>
                <text x={-NODE_W / 2 + 42} y={11} fontSize={11} fontWeight={500}>
                  {n.name.length > MAX_NAME ? `${n.name.slice(0, MAX_NAME - 8)}…${n.name.slice(-7)}` : n.name}
                </text>
                {n.status === 'error' ? (
                  <IconAlertTriangleFilled
                    className="graph-alert"
                    x={NODE_W / 2 - 20}
                    y={-17}
                    size={14}
                    aria-hidden
                  />
                ) : (
                  n.statusText !== '' && (
                    <circle className="graph-state" cx={NODE_W / 2 - 12} cy={-9} r={4.5} />
                  )
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {hovered?.facts && hovered.facts.length > 0 && (
        <div role="tooltip" className="graph-facts">
          <strong>{`${hovered.kind} ${hovered.name}`}</strong>
          <ul>
            {hovered.facts.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
