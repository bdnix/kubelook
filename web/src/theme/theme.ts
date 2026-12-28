import { createTheme, virtualColor, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

// The design tokens of Kubelook in the colours of the brand (branding/): navy greys, the blues of the hexagon as the
// accent and, in the dark scheme, the navy of the dark launch banner in place of black.

export type Scheme = 'light' | 'dark';
export type StatusKind = 'ok' | 'warning' | 'error' | 'unknown' | 'pending';

/** Cool greys, light to dark: borders, dimmed text and light-scheme surfaces. */
const gray: MantineColorsTuple = [
  '#f6f9fd',
  '#f0f5fb',
  '#dfe8f3',
  '#c7d4e5',
  '#92a5c1',
  '#62758f',
  '#475a7a',
  '#33456a',
  '#1b2d52',
  '#0b1c3f',
];

/** Mantine's dark palette: text (0) down to the page (7) and the bars (8). */
const dark: MantineColorsTuple = [
  '#e8eef8',
  '#c4d0e2',
  '#93a4c0',
  '#56698c',
  '#2c3d60',
  '#1c2c4c',
  '#111e38',
  '#0b1428',
  '#081022',
  '#050b18',
];

/** The blues of the logo, from the bright facets to the outline. The accent: primary buttons, links and the selected item. */
const cobalt: MantineColorsTuple = [
  '#eef6ff',
  '#d9eafe',
  '#b5d6fd',
  '#80bafb',
  '#4a9dfc',
  '#258ffc',
  '#0a5fd0',
  '#0249b1',
  '#063a8c',
  '#082255',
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
  light: { ok: '#147839', warning: '#ab4e08', error: '#b91c1c', unknown: '#475569', pending: '#0a5fd0' },
  dark: { ok: '#4ade80', warning: '#fbbf24', error: '#f87171', unknown: '#94a3b8', pending: '#4a9dfc' },
};

/**
 * The colours of the lines, bars and icons of charts, in the order they are given out: neighbours stay apart for
 * colour-blind readers (checked with a palette validator on both surfaces). The last is for "others". They are never
 * text and never mean a status.
 */
export const SERIES_COLOURS: Record<Scheme, string[]> = {
  light: ['#1178e0', '#f47230', '#00b0c2', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647', '#94a3b8'],
  dark: ['#258ffc', '#e76624', '#00a3b5', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263', '#64748b'],
};

/** The light scheme is tinted with the blue of the logo: the page, and the rail and sidebar beside it. */
const PAGE = { light: '#f3f8ff', dark: dark[7] };
const SIDE = { light: '#e6f0fe', dark: dark[7] };

/** The backgrounds text sits on: surfaces (cards, tables, inputs), the page, the sides and the bars. */
export const SURFACES: Record<Scheme, string[]> = {
  light: ['#ffffff', PAGE.light, SIDE.light, gray[0], gray[1]],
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
  fontFamily: "'Figtree Variable', system-ui, sans-serif",
  fontFamilyMonospace: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  headings: { fontFamily: "'Figtree Variable', system-ui, sans-serif", fontWeight: '600' },
  defaultRadius: 'sm',
  radius: { xs: '2px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  cursorType: 'pointer',
  other: { rowHeight: ROW_HEIGHT },
});

/** Status colours, the row height, the link colour and the text on the blue tint as CSS variables, per colour scheme. */
export const cssVariablesResolver: CSSVariablesResolver = () => {
  const vars = (scheme: Scheme, anchor: string) => ({
    ...Object.fromEntries(Object.entries(STATUS_COLOURS[scheme]).map(([k, c]) => [`--kl-status-${k}`, c])),
    ...Object.fromEntries(
      SERIES_COLOURS[scheme].map((c, i, all) => [`--series-${i === all.length - 1 ? 'other' : i + 1}`, c]),
    ),
    '--chart-grid': scheme === 'light' ? '#e6edf6' : '#223252',
    '--kl-page': PAGE[scheme],
    '--kl-side': SIDE[scheme],
    '--mantine-color-anchor': anchor,
    // Field errors in the status error colour, which reads at AA on every surface (Mantine's dark default does not).
    '--mantine-color-error': STATUS_COLOURS[scheme].error,
  });
  return {
    variables: { '--kl-row-height': `${ROW_HEIGHT}px` },
    light: { ...vars('light', cobalt[6]), '--kl-tint-text': cobalt[7] },
    dark: {
      ...vars('dark', cobalt[4]),
      '--kl-tint-text': cobalt[3],
      // Mantine's own tint is as dark as the navy pages: the selected item would not show.
      '--mantine-primary-color-light': 'rgb(37 143 252 / 0.18)',
      '--mantine-primary-color-light-hover': 'rgb(37 143 252 / 0.26)',
      '--mantine-primary-color-light-color': cobalt[3],
    },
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
