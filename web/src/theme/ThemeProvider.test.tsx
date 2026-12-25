import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createThemeStore } from '../state/theme';
import { ThemeProvider } from './ThemeProvider';
import { prefersDark } from '../test/media';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
}

const scheme = () => document.documentElement.getAttribute('data-mantine-color-scheme');

describe('ThemeProvider', () => {
  afterEach(() => prefersDark(false));

  it('shows the theme the user chose', () => {
    const store = createThemeStore({ storage: memoryStorage({ 'kubelook.theme': 'dark' }) });
    render(<ThemeProvider store={store}>page</ThemeProvider>);
    expect(scheme()).toBe('dark');
  });

  it('follows a change of the setting without a reload', () => {
    const store = createThemeStore({ storage: memoryStorage() });
    render(<ThemeProvider store={store}>page</ThemeProvider>);
    act(() => store.getState().setTheme('dark'));
    expect(scheme()).toBe('dark');
    act(() => store.getState().setTheme('light'));
    expect(scheme()).toBe('light');
  });

  it('follows the system colour scheme while the setting is "system"', () => {
    prefersDark(true);
    const store = createThemeStore({ storage: memoryStorage() });
    render(<ThemeProvider store={store}>page</ThemeProvider>);
    expect(scheme()).toBe('dark');
  });
});
