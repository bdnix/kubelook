import { createTheme, virtualColor, type CSSVariablesResolver, type MantineTheme } from '@mantine/core';
import type { Direction, DirectionId, Scheme } from './directions';

// The design tokens of Kubelook (PLAN.md §3.4): their values are written only in ./directions.ts.

/** Density: the height of a table row, so a list shows about 24 rows at 1440×900. */
export const ROW_HEIGHT = 32;

/** The direction the app uses until the owner chooses one (D3). */
export const DEFAULT_DIRECTION: DirectionId = 'slate';

/** What the gallery's token sheet reads from `theme.other`. */
export interface ThemeOther {
  rowHeight: number;
  direction: Direction;
}

export function buildTheme(direction: Direction) {
  const { colors, accent, accentShade, radius } = direction;
  const theme = createTheme({
    // The primary is a virtual colour so that Mantine picks the text colour of a filled button per colour scheme;
    // with a plain palette it computes it once, for the light scheme.
    colors: { ...colors, primary: virtualColor({ name: 'primary', light: accent, dark: accent }) },
    primaryColor: 'primary',
    primaryShade: accentShade,
    autoContrast: true,
    black: direction.black,
    white: '#ffffff',
    fontFamily: "'Inter Variable', system-ui, sans-serif",
    fontFamilyMonospace: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
    headings: { fontFamily: "'Inter Variable', system-ui, sans-serif", fontWeight: direction.headingWeight },
    defaultRadius: 'sm',
    radius: {
      xs: `${radius[0]}px`,
      sm: `${radius[1]}px`,
      md: `${radius[2]}px`,
      lg: `${radius[3]}px`,
      xl: `${radius[4]}px`,
    },
    cursorType: 'pointer',
    other: { rowHeight: ROW_HEIGHT, direction } satisfies ThemeOther,
  });
  const anchor = (scheme: Scheme) => colors[accent]?.[scheme === 'light' ? accentShade.light : 4] ?? '';
  const vars = (scheme: Scheme) => ({
    ...Object.fromEntries(Object.entries(direction.status[scheme]).map(([k, c]) => [`--kl-status-${k}`, c])),
    '--mantine-color-anchor': anchor(scheme),
  });
  const cssVariablesResolver: CSSVariablesResolver = () => ({
    variables: { '--kl-row-height': `${ROW_HEIGHT}px` },
    light: vars('light'),
    dark: vars('dark'),
  });
  return { theme, cssVariablesResolver };
}

export const themeOther = (theme: MantineTheme) => theme.other as ThemeOther;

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
