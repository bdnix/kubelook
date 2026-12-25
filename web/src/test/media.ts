import { vi } from 'vitest';

let dark = false;
const listeners = new Set<(e: MediaQueryListEvent) => void>();

/** jsdom has no matchMedia; Mantine reads `(prefers-color-scheme: dark)` from it. */
export function installMatchMedia(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-color-scheme: dark)' && dark;
    },
    media: query,
    onchange: null,
    addEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
    addListener: (l: (e: MediaQueryListEvent) => void) => listeners.add(l),
    removeListener: (l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
    dispatchEvent: () => false,
  }));
}

/** Sets whether the system prefers a dark colour scheme. */
export function prefersDark(on: boolean): void {
  dark = on;
}
