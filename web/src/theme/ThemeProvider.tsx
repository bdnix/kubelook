import '@fontsource-variable/inter';
import '@mantine/core/styles.css';
import { MantineProvider } from '@mantine/core';
import { useMemo, type ReactNode } from 'react';
import { colorSchemeManager, themeStore, type ThemeStore } from '../state/theme';
import { DIRECTIONS, type DirectionId } from './directions';
import { buildTheme, DEFAULT_DIRECTION } from './theme';

/** Mantine with Kubelook's theme, in the colour scheme the user chose (Settings → Theme). */
export function ThemeProvider({
  store = themeStore,
  direction = DEFAULT_DIRECTION,
  children,
}: {
  store?: ThemeStore;
  /** The candidate look (D3); only the gallery passes another. */
  direction?: DirectionId;
  children: ReactNode;
}) {
  const manager = useMemo(() => colorSchemeManager(store), [store]);
  const { theme, cssVariablesResolver } = useMemo(() => buildTheme(DIRECTIONS[direction]), [direction]);
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      colorSchemeManager={manager}
      defaultColorScheme="auto"
    >
      {children}
    </MantineProvider>
  );
}
