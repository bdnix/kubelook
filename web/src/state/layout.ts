import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

const STORAGE_KEY = 'kubelook.layout';

interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** How the user arranged the frame of the app in this browser. A size is absent until the user changes it. */
export interface LayoutChoices {
  railCollapsed: boolean;
  sidebarHidden: boolean;
  /** The titles of the sidebar sections the user closed. */
  closedSections: string[];
  drawerWidth?: number | undefined;
  dockHeight?: number | undefined;
  dockCollapsed: boolean;
}

export interface LayoutState extends LayoutChoices {
  change: (next: Partial<LayoutChoices>) => void;
  toggleSection: (title: string) => void;
}

export const LAYOUT_DEFAULTS: LayoutChoices = {
  railCollapsed: false,
  sidebarHidden: false,
  closedSections: [],
  drawerWidth: undefined,
  dockHeight: undefined,
  dockCollapsed: false,
};

const size = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** Reads what an earlier visit saved. Anything unreadable falls back to the default. */
function parse(saved: string | null): LayoutChoices {
  const v = (JSON.parse(saved ?? '{}') ?? {}) as Record<string, unknown>;
  return {
    railCollapsed: v['railCollapsed'] === true,
    sidebarHidden: v['sidebarHidden'] === true,
    closedSections: Array.isArray(v['closedSections'])
      ? v['closedSections'].filter((s): s is string => typeof s === 'string')
      : [],
    drawerWidth: size(v['drawerWidth']),
    dockHeight: size(v['dockHeight']),
    dockCollapsed: v['dockCollapsed'] === true,
  };
}

/** The layout choices, saved per browser. Storage is injected because it can be blocked or full. */
export function createLayoutStore({ storage }: { storage: KeyValueStorage }) {
  let initial = LAYOUT_DEFAULTS;
  try {
    initial = parse(storage.getItem(STORAGE_KEY));
  } catch {
    // storage unavailable or damaged: use the defaults
  }
  return createStore<LayoutState>()((set, get) => ({
    ...initial,
    change: (next) => {
      set(next);
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(get()));
      } catch {
        // not saved; the choice still applies for this page
      }
    },
    toggleSection: (title) => {
      const closed = get().closedSections;
      get().change({
        closedSections: closed.includes(title) ? closed.filter((s) => s !== title) : [...closed, title],
      });
    },
  }));
}

export const layoutStore = createLayoutStore({ storage: window.localStorage });

export function useLayout(): LayoutState {
  return useStore(layoutStore);
}
