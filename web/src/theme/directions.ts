import { DEFAULT_THEME, type MantineColorsTuple } from '@mantine/core';

// Three candidate looks for the owner to choose from (D3). The chosen one stays; the others are deleted.

export type StatusKind = 'ok' | 'warning' | 'error' | 'unknown' | 'pending';
export type Scheme = 'light' | 'dark';

export interface Direction {
  label: string;
  /** Palettes: `gray` (borders, dimmed text), `dark` (dark-scheme backgrounds and text), and the accent. */
  colors: { gray: MantineColorsTuple; dark: MantineColorsTuple } & Record<string, MantineColorsTuple>;
  /** The accent palette: primary buttons, links, the selected item. */
  accent: string;
  accentShade: Record<Scheme, 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9>;
  /** Text colour of the light scheme. */
  black: string;
  /** Corner radii xs to xl, in px; components use sm. */
  radius: [number, number, number, number, number];
  headingWeight: string;
  /** Status colours, used as text and icons, so each must read at WCAG AA on every surface of its scheme. */
  status: Record<Scheme, Record<StatusKind, string>>;
  /** The backgrounds text sits on: the page, then surfaces (cards, the drawer, inputs) and the bars. */
  surfaces: Record<Scheme, string[]>;
}

const slate: MantineColorsTuple = [
  '#f8fafc',
  '#f1f5f9',
  '#e2e8f0',
  '#cbd5e1',
  '#94a3b8',
  '#64748b',
  '#475569',
  '#334155',
  '#1e293b',
  '#0f172a',
];
const slateDark: MantineColorsTuple = [
  '#e6e9ef',
  '#c1c7d0',
  '#8b93a1',
  '#5c6573',
  '#3a414c',
  '#2a3039',
  '#1f242c',
  '#15191f',
  '#101318',
  '#0a0c10',
];
const cobalt: MantineColorsTuple = [
  '#eef4ff',
  '#dbe6fe',
  '#bfd3fe',
  '#93b4fd',
  '#6090fa',
  '#3b6ef6',
  '#2556eb',
  '#1d45d8',
  '#1e3aaf',
  '#1e3a8a',
];

const mist: MantineColorsTuple = [
  '#f8f7fc',
  '#f0eef7',
  '#e3e0ee',
  '#cdc8dd',
  '#a29cb8',
  '#77708f',
  '#5a5470',
  '#423d55',
  '#2b2740',
  '#1a1729',
];
const night: MantineColorsTuple = [
  '#ece9f7',
  '#c9c4dc',
  '#9a94b0',
  '#6e6886',
  '#4a4560',
  '#343048',
  '#262238',
  '#1a1729',
  '#14111f',
  '#0d0b16',
];
const violet: MantineColorsTuple = [
  '#f5f3ff',
  '#ede9fe',
  '#ddd6fe',
  '#c4b5fd',
  '#a78bfa',
  '#8b5cf6',
  '#7c3aed',
  '#6d28d9',
  '#5b21b6',
  '#4c1d95',
];

const m = DEFAULT_THEME.colors;

export const DIRECTIONS = {
  /** (a) A quiet developer tool: cool slate greys, white or near-black pages, one cobalt accent. */
  slate: {
    label: 'Slate: quiet developer tool',
    colors: { gray: slate, dark: slateDark, cobalt },
    accent: 'cobalt',
    accentShade: { light: 6, dark: 6 },
    black: '#0f172a',
    radius: [2, 6, 8, 12, 16],
    headingWeight: '600',
    status: {
      light: { ok: '#15803d', warning: '#b45309', error: '#b91c1c', unknown: '#475569', pending: '#2556eb' },
      dark: { ok: '#4ade80', warning: '#fbbf24', error: '#f87171', unknown: '#94a3b8', pending: '#6090fa' },
    },
    surfaces: { light: ['#ffffff', slate[0], slate[1]], dark: [slateDark[7], slateDark[6], slateDark[8]] },
  },
  /** (b) Mantine's own theme, lightly tuned: its greys and blue, with Kubelook's status colours and density. */
  mantine: {
    label: "Mantine: the library's own look",
    colors: { gray: m.gray, dark: m.dark, blue: m.blue },
    accent: 'blue',
    accentShade: { light: 6, dark: 8 },
    black: '#000000',
    radius: [2, 4, 8, 16, 32],
    headingWeight: '700',
    status: {
      light: {
        // Mantine's darkest green and orange miss AA on its light grey surfaces, so these two are darker.
        ok: '#237032',
        warning: '#b8400b',
        error: m.red[9],
        unknown: m.gray[7],
        pending: m.blue[8],
      },
      dark: { ok: m.green[4], warning: m.yellow[4], error: m.red[4], unknown: m.gray[5], pending: m.blue[4] },
    },
    surfaces: { light: ['#ffffff', m.gray[0], m.gray[1]], dark: [m.dark[7], m.dark[6], m.dark[8]] },
  },
  /** (c) A bolder branded look: violet accent, violet-tinted greys, deep night backgrounds, rounder corners. */
  violet: {
    label: 'Violet: bold and branded',
    colors: { gray: mist, dark: night, violet },
    accent: 'violet',
    accentShade: { light: 6, dark: 4 },
    black: '#1a1729',
    radius: [4, 8, 12, 16, 24],
    headingWeight: '700',
    status: {
      light: { ok: '#047857', warning: '#92400e', error: '#be123c', unknown: '#5a5470', pending: '#6d28d9' },
      dark: { ok: '#34d399', warning: '#fbbf24', error: '#fb7185', unknown: '#a29cb8', pending: '#a78bfa' },
    },
    surfaces: { light: ['#ffffff', mist[0], mist[1]], dark: [night[7], night[6], night[8]] },
  },
} satisfies Record<string, Direction>;

export type DirectionId = keyof typeof DIRECTIONS;
export const DIRECTION_IDS = Object.keys(DIRECTIONS) as DirectionId[];
