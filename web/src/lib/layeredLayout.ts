export interface LayoutNode {
  id: string;
}

export interface LayoutLink {
  source: string;
  target: string;
}

export interface Point {
  x: number;
  y: number;
}

/** The distance between the centres of two columns and of two rows; a node is 150 by 36 (Graph.tsx). */
export const COLUMN = 210;
export const ROW = 52;

/**
 * Places a graph in columns from left to right: a node is one column after the last node that points at it. Parts
 * that are not connected stand apart, and no two nodes overlap. The result depends only on the input.
 */
export function layeredLayout(
  nodes: readonly LayoutNode[],
  links: readonly LayoutLink[],
): Map<string, Point> {
  const known = new Set(nodes.map((n) => n.id));
  const out = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const into = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const { source, target } of links) {
    if (source === target || !known.has(source) || !known.has(target)) continue;
    out.get(source)?.push(target);
    into.get(target)?.push(source);
  }
  const outOf = (id: string) => out.get(id) ?? [];
  const intoOf = (id: string) => into.get(id) ?? [];

  // The connected parts, in the order of the input.
  const seen = new Set<string>();
  const parts: string[][] = [];
  for (const { id } of nodes) {
    if (seen.has(id)) continue;
    seen.add(id);
    const part = [id];
    for (let i = 0; i < part.length; i++) {
      const at = part[i] as string;
      for (const next of [...outOf(at), ...intoOf(at)]) {
        if (seen.has(next)) continue;
        seen.add(next);
        part.push(next);
      }
    }
    parts.push(part);
  }

  // Each part as columns of ids, and its size in cells.
  const blocks = parts.map((part) => {
    // Nodes leave in topological order; what is left over is in a cycle and leaves in input order.
    const waiting = new Map(part.map((id) => [id, intoOf(id).length]));
    const column = new Map(part.map((id) => [id, 0]));
    const ready = part.filter((id) => waiting.get(id) === 0);
    const done = new Set<string>();
    while (done.size < part.length) {
      const id = ready.shift() ?? (part.find((p) => !done.has(p)) as string);
      if (done.has(id)) continue;
      done.add(id);
      for (const next of outOf(id)) {
        if (done.has(next)) continue;
        column.set(next, Math.max(column.get(next) ?? 0, (column.get(id) ?? 0) + 1));
        const left = (waiting.get(next) ?? 0) - 1;
        waiting.set(next, left);
        if (left === 0) ready.push(next);
      }
    }
    const columns: string[][] = [];
    for (const id of part) (columns[column.get(id) ?? 0] ??= []).push(id);
    // Columns that a cycle skipped are closed up. A node stands level with the nodes that point at it.
    const dense = columns.filter((c) => c.length > 0);
    const place = new Map<string, number>();
    for (const c of dense) {
      const level = (id: string) => {
        const rows = intoOf(id).flatMap((p) => place.get(p) ?? []);
        return rows.length === 0 ? 0 : rows.reduce((a, b) => a + b, 0) / rows.length;
      };
      c.sort((a, b) => level(a) - level(b));
      c.forEach((id, i) => place.set(id, i));
    }
    return { columns: dense, height: Math.max(...dense.map((c) => c.length)) };
  });

  // The parts fill rows, so that the whole is wider than it is high.
  const cells = blocks.reduce((sum, b) => sum + b.columns.length * COLUMN * (b.height + 0.5) * ROW, 0);
  const widest = Math.max(0, ...blocks.map((b) => b.columns.length * COLUMN));
  const limit = Math.max(widest, Math.sqrt(cells * 4));
  const points = new Map<string, Point>();
  let x = 0;
  let y = 0;
  let tallest = 0;
  for (const { columns, height } of blocks) {
    if (x > 0 && x + columns.length * COLUMN > limit) {
      x = 0;
      y += (tallest + 0.5) * ROW;
      tallest = 0;
    }
    columns.forEach((c, i) =>
      c.forEach((id, j) => points.set(id, { x: x + i * COLUMN, y: y + (j + (height - c.length) / 2) * ROW })),
    );
    x += columns.length * COLUMN;
    tallest = Math.max(tallest, height);
  }
  return points;
}
