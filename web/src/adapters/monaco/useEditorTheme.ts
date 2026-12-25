import { useComputedColorScheme } from '@mantine/core';

/** Monaco's own theme for the app's colour scheme. */
export function useEditorTheme(): 'vs' | 'vs-dark' {
  return useComputedColorScheme('light') === 'dark' ? 'vs-dark' : 'vs';
}
