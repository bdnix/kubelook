import type { MantineColorScheme, MantineColorSchemeManager } from '@mantine/core';
import { createStore } from 'zustand/vanilla';

export type Theme = 'system' | 'light' | 'dark';
const THEMES: readonly Theme[] = ['system', 'light', 'dark'];
const STORAGE_KEY = 'kubelook.theme';

interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

/** The user's theme setting. Storage is injected because it can be blocked or full. */
export function createThemeStore({ storage }: { storage: KeyValueStorage }) {
  let initial: Theme = 'system';
  try {
    const stored = storage.getItem(STORAGE_KEY);
    if (THEMES.includes(stored as Theme)) initial = stored as Theme;
  } catch {
    // storage unavailable: use the default
  }

  return createStore<ThemeState>()((set) => ({
    theme: initial,
    setTheme: (theme) => {
      try {
        storage.setItem(STORAGE_KEY, theme);
      } catch {
        // not persisted; the choice still applies for this page
      }
      set({ theme });
    },
  }));
}

export type ThemeStore = ReturnType<typeof createThemeStore>;

export const themeStore = createThemeStore({ storage: window.localStorage });

const toMantine = (theme: Theme): MantineColorScheme => (theme === 'system' ? 'auto' : theme);

/** Lets Mantine read and change the setting, and hears changes made elsewhere (Settings, the saved settings). */
export function colorSchemeManager(store: ThemeStore): MantineColorSchemeManager {
  let unsubscribe: (() => void) | undefined;
  return {
    get: () => toMantine(store.getState().theme),
    set: (value) => store.getState().setTheme(value === 'auto' ? 'system' : value),
    subscribe: (onUpdate) => {
      unsubscribe?.();
      unsubscribe = store.subscribe((state) => onUpdate(toMantine(state.theme)));
    },
    unsubscribe: () => {
      unsubscribe?.();
      unsubscribe = undefined;
    },
    clear: () => store.getState().setTheme('system'),
  };
}
