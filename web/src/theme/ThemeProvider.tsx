import '@fontsource-variable/figtree';
import '@mantine/core/styles.layer.css';
import { MantineProvider } from '@mantine/core';
import { useMemo, type ReactNode } from 'react';
import { colorSchemeManager, themeStore, type ThemeStore } from '../state/theme';
import { cssVariablesResolver, theme } from './theme';

/** Mantine with Kubelook's theme, in the colour scheme the user chose (Settings → Theme). */
export function ThemeProvider({ store = themeStore, children }: { store?: ThemeStore; children: ReactNode }) {
  const manager = useMemo(() => colorSchemeManager(store), [store]);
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
