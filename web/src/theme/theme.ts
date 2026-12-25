import { createTheme, virtualColor, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

// The design tokens of Kubelook (PLAN.md §3.4): the only place their values are written. The look is "slate"
// (D3): a quiet developer tool with cool slate greys, white or near-black pages and one cobalt accent.

export type Scheme = 'light' | 'dark';
export type StatusKind = 'ok' | 'warning' | 'error' | 'unknown' | 'pending';

/** Cool greys, light to dark: borders, dimmed text and light-scheme surfaces. */
const gray: MantineColorsTuple = [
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

/** Mantine's dark palette: text (0) down to the page (7) and the bars (8). */
const dark: MantineColorsTuple = [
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

/** The accent: primary buttons, links and the selected item. */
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

/** Danger buttons (delete, drain); shade 6 carries white text at 4.8:1. */
const red: MantineColorsTuple = [
  '#fef2f2',
  '#fee2e2',
  '#fecaca',
  '#fca5a5',
  '#f87171',
  '#ef4444',
  '#dc2626',
  '#b91c1c',
  '#991b1b',
  '#7f1d1d',
];

/** Warning banners: amber, whose darkest shade gives a dark-scheme banner as quiet as the red and cobalt ones. */
const yellow: MantineColorsTuple = [
  '#fffbeb',
  '#fef3c7',
  '#fde68a',
  '#fcd34d',
  '#fbbf24',
  '#f59e0b',
  '#d97706',
  '#b45309',
  '#92400e',
  '#78350f',
];

/** Status colours, used as text and icons, so each reads at WCAG AA on every surface of its scheme (a test holds it). */
export const STATUS_COLOURS: Record<Scheme, Record<StatusKind, string>> = {
  light: { ok: '#15803d', warning: '#b45309', error: '#b91c1c', unknown: '#475569', pending: '#2556eb' },
  dark: { ok: '#4ade80', warning: '#fbbf24', error: '#f87171', unknown: '#94a3b8', pending: '#6090fa' },
};

/** The backgrounds text sits on: the page, then surfaces (cards, the drawer, inputs) and the bars. */
export const SURFACES: Record<Scheme, string[]> = {
  light: ['#ffffff', gray[0], gray[1]],
  dark: [dark[7], dark[6], dark[8]],
};

/** Density: the height of a table row, so a list shows about 24 rows at 1440×900. */
export const ROW_HEIGHT = 32;

export const theme = createTheme({
  // The primary is a virtual colour so that Mantine picks the text colour of a filled button per colour scheme;
  // with a plain palette it computes it once, for the light scheme.
  colors: {
    gray,
    dark,
    cobalt,
    red,
    yellow,
    primary: virtualColor({ name: 'primary', light: 'cobalt', dark: 'cobalt' }),
  },
  primaryColor: 'primary',
  primaryShade: 6,
  autoContrast: true,
  black: gray[9],
  white: '#ffffff',
  fontFamily: "'Inter Variable', system-ui, sans-serif",
  fontFamilyMonospace: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  headings: { fontFamily: "'Inter Variable', system-ui, sans-serif", fontWeight: '600' },
  defaultRadius: 'sm',
  radius: { xs: '2px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  cursorType: 'pointer',
  other: { rowHeight: ROW_HEIGHT },
});

/** Status colours, the row height and the link colour as CSS variables, per colour scheme. */
export const cssVariablesResolver: CSSVariablesResolver = () => {
  const vars = (scheme: Scheme, anchor: string) => ({
    ...Object.fromEntries(Object.entries(STATUS_COLOURS[scheme]).map(([k, c]) => [`--kl-status-${k}`, c])),
    '--mantine-color-anchor': anchor,
    // Field errors in the status error colour, which reads at AA on every surface (Mantine's dark default does not).
    '--mantine-color-error': STATUS_COLOURS[scheme].error,
  });
  return {
    variables: { '--kl-row-height': `${ROW_HEIGHT}px` },
    light: vars('light', cobalt[6]),
    dark: vars('dark', cobalt[4]),
  };
};

/** The WCAG 2.2 contrast ratio of two `#rrggbb` colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}
