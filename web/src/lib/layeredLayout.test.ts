import { describe, expect, it } from 'vitest';
import { COLUMN, layeredLayout, ROW } from './layeredLayout';

const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const links = [
  { source: 'a', target: 'b' },
  { source: 'b', target: 'c' },
  { source: 'a', target: 'd' },
];

describe('layeredLayout', () => {
  it('gives the same coordinates for the same input, every time', () => {
    const first = [...layeredLayout(nodes, links).entries()];
    const second = [...layeredLayout(nodes, links).entries()];
    expect(second).toEqual(first);
  });

  it('places every node at finite, distinct coordinates', () => {
    const out = layeredLayout(nodes, links);
    expect([...out.keys()].sort()).toEqual(['a', 'b', 'c', 'd']);
    const spots = new Set<string>();
    for (const { x, y } of out.values()) {
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      spots.add(`${x.toFixed(2)},${y.toFixed(2)}`);
    }
    expect(spots.size).toBe(4);
  });

  it('keeps linked nodes closer than a node that is far down the chain', () => {
    const chain = Array.from({ length: 6 }, (_, i) => ({ id: `n${i}` }));
    const out = layeredLayout(
      chain,
      chain.slice(1).map((n, i) => ({ source: `n${i}`, target: n.id })),
    );
    const d = (a: string, b: string) =>
      Math.hypot((out.get(a)?.x ?? 0) - (out.get(b)?.x ?? 0), (out.get(a)?.y ?? 0) - (out.get(b)?.y ?? 0));
    expect(d('n0', 'n1')).toBeLessThan(d('n0', 'n5'));
  });

  it('puts a node to the right of what points at it, and overlaps nothing', () => {
    const fan = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}` }));
    const out = layeredLayout(
      [{ id: 'web' }, ...fan, { id: 'alone' }],
      fan.map((p) => ({ source: 'web', target: p.id })),
    );
    for (const p of fan) expect(out.get(p.id)?.x).toBe((out.get('web')?.x ?? 0) + COLUMN);
    const all = [...out.values()];
    all.forEach((a, i) =>
      all.slice(i + 1).forEach((b) => {
        expect(Math.abs(a.x - b.x) >= COLUMN || Math.abs(a.y - b.y) >= ROW).toBe(true);
      }),
    );
  });

  it('places the nodes of a cycle', () => {
    const out = layeredLayout(nodes, [...links, { source: 'c', target: 'a' }, { source: 'd', target: 'd' }]);
    expect(out.size).toBe(4);
  });

  it('ignores a link to a node that is not there', () => {
    const out = layeredLayout(nodes, [...links, { source: 'a', target: 'missing' }]);
    expect(out.size).toBe(4);
  });

  it('handles no nodes and one node', () => {
    expect(layeredLayout([], []).size).toBe(0);
    expect(layeredLayout([{ id: 'only' }], []).get('only')).toBeDefined();
  });

  it('starts a new row for the parts that do not fit beside the others, and overlaps nothing', () => {
    const pairs = Array.from({ length: 12 }, (_, i) => i);
    const out = layeredLayout(
      pairs.flatMap((i) => [{ id: `from${i}` }, { id: `to${i}` }]),
      pairs.map((i) => ({ source: `from${i}`, target: `to${i}` })),
    );
    const all = [...out.values()];
    expect(new Set(all.map((p) => p.y)).size).toBeGreaterThan(1);
    expect(Math.max(...all.map((p) => p.x))).toBeLessThan(12 * COLUMN);
    expect(new Set(all.map((p) => `${p.x},${p.y}`)).size).toBe(24);
    for (const i of pairs) expect(out.get(`to${i}`)?.y).toBe(out.get(`from${i}`)?.y);
  });

  it('places a graph that goes round in a circle, a link to itself and a link to nowhere', () => {
    const out = layeredLayout(nodes.slice(0, 3), [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'a' },
      { source: 'a', target: 'a' },
      { source: 'c', target: 'gone' },
    ]);
    expect(out.size).toBe(3);
    expect(['a', 'b', 'c'].map((id) => out.get(id)?.x)).toEqual([0, COLUMN, 2 * COLUMN]);
  });
});
