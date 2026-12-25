import { describe, expect, it, vi } from 'vitest';
import { colorSchemeManager, createThemeStore } from './theme';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe('theme store', () => {
  it('defaults to system', () => {
    expect(createThemeStore({ storage: fakeStorage() }).getState().theme).toBe('system');
  });

  it('setTheme persists the choice to kubelook.theme', () => {
    const storage = fakeStorage();
    const store = createThemeStore({ storage });
    store.getState().setTheme('dark');
    expect(store.getState().theme).toBe('dark');
    expect(storage.data['kubelook.theme']).toBe('dark');
  });

  it('starts from a stored theme', () => {
    expect(createThemeStore({ storage: fakeStorage({ 'kubelook.theme': 'dark' }) }).getState().theme).toBe(
      'dark',
    );
  });

  it('ignores an invalid stored value', () => {
    expect(createThemeStore({ storage: fakeStorage({ 'kubelook.theme': 'neon' }) }).getState().theme).toBe(
      'system',
    );
  });

  it('keeps working when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const store = createThemeStore({ storage: broken });
    expect(store.getState().theme).toBe('system');
    store.getState().setTheme('dark');
    expect(store.getState().theme).toBe('dark');
  });
});

describe('colorSchemeManager', () => {
  it('reads and writes the store, with "system" as Mantine\'s "auto"', () => {
    const store = createThemeStore({ storage: fakeStorage() });
    const manager = colorSchemeManager(store);
    expect(manager.get('light')).toBe('auto');
    manager.set('dark');
    expect(store.getState().theme).toBe('dark');
    manager.set('auto');
    expect(store.getState().theme).toBe('system');
  });

  it('tells Mantine about changes made elsewhere until it unsubscribes', () => {
    const store = createThemeStore({ storage: fakeStorage() });
    const manager = colorSchemeManager(store);
    const onUpdate = vi.fn();
    manager.subscribe(onUpdate);
    store.getState().setTheme('light');
    expect(onUpdate).toHaveBeenLastCalledWith('light');
    manager.unsubscribe();
    store.getState().setTheme('dark');
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });
});
