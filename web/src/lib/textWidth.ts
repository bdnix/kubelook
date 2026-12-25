/** The widths of Inter's characters at 14 px, measured in Chromium, grouped by width. */
const GROUPS: [number, string][] = [
  [3.4, 'ijl'],
  [4.1, " !,.:I';`"],
  [4.8, 't|()[]/\\fr'],
  [5.7, '1{}'],
  [6.6, '-_"^*'],
  [7.6, 's?xkz'],
  [8, 'Jcavy7L'],
  [8.5, 'e5Fhnu2Eo3bdgpq'],
  [9, '689#P0Z$&4RST'],
  [9.6, 'B+<=>~KXYAV'],
  [10.6, 'CDGHUNOQ'],
  [12.6, 'mMw'],
  [13.8, '%@W'],
];
const WIDTH = new Map(GROUPS.flatMap(([width, characters]) => [...characters].map((c) => [c, width])));

/** About how many pixels a text takes in the interface font at 14 px, without asking the browser to lay it out. */
export function textWidth(text: string): number {
  let width = 0;
  // A character that was not measured, such as a CJK one, counts as a full square.
  for (const c of text) width += WIDTH.get(c) ?? 14;
  return width;
}
