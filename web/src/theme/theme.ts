import { createTheme, virtualColor, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

// The design tokens of Kubelook (PLAN.md §3.4): the only place their values are written. The look follows Headlamp's
// Light and Dark themes (kubernetes-sigs/headlamp, frontend/src/components/App/defaultAppThemes.ts): warm grey
// neutrals, a near-black primary in light and a near-white one in dark, link blue #0072c9, radius 6, and a yellow
// marker for the selected item.

/** Warm greys, light to dark: borders, dimmed text, and the primary (buttons), shade 7 in light and 0 in dark. */
const gray: MantineColorsTuple = [
  '#faf9f8',
  '#f3f2f1',
  '#edebe9',
  '#e1dfdd',
  '#c8c6c4',
  '#a19f9d',
  '#605e5c',
  '#414141',
  '#292827',
  '#1b1a19',
];

/** Mantine's dark palette: text (0) down to the page (7) and the bars (8). */
const dark: MantineColorsTuple = [
  '#faf9f8',
  '#cdcdcd',
  '#a19f9d',
  '#8a8886',
  '#605e5c',
  '#484644',
  '#313131',
  '#292827',
  '#252423',
  '#1b1a19',
];

/** Link and information blue; shade 6 is Headlamp's link colour. */
const blue: MantineColorsTuple = [
  '#eff6fc',
  '#deecf9',
  '#c7e0f4',
  '#a0cbef',
  '#6cb2ea',
  '#2b88d8',
  '#0072c9',
  '#005fa8',
  '#004c87',
  '#003966',
];

/** The yellow marker of the selected item in the sidebar. */
export const MARKER = '#f2e600';

export type StatusKind = 'ok' | 'warning' | 'error' | 'unknown' | 'pending';

/** Status colours, used as text and icons, so each reads at WCAG AA on every surface of its theme. */
export const STATUS_COLOURS: Record<'light' | 'dark', Record<StatusKind, string>> = {
  light: { ok: '#107c10', warning: '#b54100', error: '#c62828', unknown: '#605e5c', pending: '#0067b8' },
  dark: { ok: '#6ccb5f', warning: '#ffb568', error: '#f1999b', unknown: '#c8c6c4', pending: '#6cb2ea' },
};

/** The backgrounds text sits on: the page, then surfaces (cards, the drawer, inputs) and the bars. */
export const SURFACES: Record<'light' | 'dark', string[]> = {
  light: ['#ffffff', gray[0], gray[1]],
  dark: [dark[7], dark[6], dark[8]],
};

/** Density: the height of a table row, so a list shows about 24 rows at 1440×900. */
export const ROW_HEIGHT = 32;

export const theme = createTheme({
  // The primary is a virtual colour so that Mantine picks the text colour of a filled button per colour scheme
  // (dark text on the near-white dark-scheme primary); with plain 'gray' it would be white in both.
  colors: { gray, dark, blue, primary: virtualColor({ name: 'primary', light: 'gray', dark: 'gray' }) },
  primaryColor: 'primary',
  primaryShade: { light: 7, dark: 0 },
  autoContrast: true,
  black: '#292827',
  white: '#ffffff',
  fontFamily: "'Inter Variable', system-ui, sans-serif",
  fontFamilyMonospace: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  headings: { fontFamily: "'Inter Variable', system-ui, sans-serif", fontWeight: '600' },
  defaultRadius: 'sm',
  radius: { xs: '2px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  cursorType: 'pointer',
  focusRing: 'auto',
  other: { rowHeight: ROW_HEIGHT },
});

/** Status colours, the marker, the row height and the link colour as CSS variables, per colour scheme. */
export const cssVariablesResolver: CSSVariablesResolver = () => {
  const vars = (scheme: 'light' | 'dark') =>
    Object.fromEntries(
      Object.entries(STATUS_COLOURS[scheme]).map(([kind, colour]) => [`--kl-status-${kind}`, colour]),
    );
  return {
    variables: { '--kl-marker': MARKER, '--kl-row-height': `${ROW_HEIGHT}px` },
    // Links are blue, not the grey primary colour Mantine would use.
    light: { ...vars('light'), '--mantine-color-anchor': blue[6] },
    dark: { ...vars('dark'), '--mantine-color-anchor': blue[4] },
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
