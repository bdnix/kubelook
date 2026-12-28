/** The widths of Figtree's characters at 14 px and weight 500, measured in Chromium, grouped by width. */
const GROUPS: [number, string][] = [
  [3.4, "'.l`,i "],
  [3.9, '|:;jI'],
  [4.6, '![]'],
  [5.4, '"r()ft'],
  [5.8, '{}/\\-1'],
  [6.5, '_s'],
  [7.2, '*zxk?a'],
  [7.9, 'LJvy7cF3e^$Thnu'],
  [8.3, '2695oqPdbEgp~'],
  [9, 'BS8Y4K+<=>#RXZ0&'],
  [10.1, 'ADVUC'],
  [10.9, 'HGNOQ'],
  [11.2, '%w'],
  [12, 'Mm'],
  [13.9, 'W@'],
];
const WIDTH = new Map(GROUPS.flatMap(([width, characters]) => [...characters].map((c) => [c, width])));

/** About how many pixels a text takes in the interface font at 14 px, without asking the browser to lay it out. */
export function textWidth(text: string): number {
  let width = 0;
  // A character that was not measured, such as a CJK one, counts as a full square.
  for (const c of text) width += WIDTH.get(c) ?? 14;
  return width;
}
