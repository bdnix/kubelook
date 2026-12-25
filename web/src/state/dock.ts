import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { layoutStore } from './layout';

export interface LogTabProps {
  cluster: string;
  namespace: string;
  pod: string;
  containers: string[];
}

export interface ShellTabProps {
  cluster: string;
  namespace: string;
  pod: string;
  container: string;
  /** A node shell: the pod is removed when the tab closes. */
  nodeShell?: boolean;
  /** The tab came from another window: a shell cannot move, so it asks for a new one. */
  moved?: boolean;
}

export type DockTab =
  | { id: string; title: string; kind: 'logs'; props: LogTabProps }
  | { id: string; title: string; kind: 'shell'; props: ShellTabProps };

export interface DockState {
  tabs: DockTab[];
  active: string | null;
  /** Whether the jobs are shown in place of the active tab. */
  jobs: boolean;
  /** Opens a tab, or activates the one with the same id. */
  open(tab: DockTab): void;
  close(id: string): void;
  activate(id: string): void;
  showJobs(show: boolean): void;
}

/** `onOpen` hears every request to open a tab, also for one that is open already. */
export function createDockStore(onOpen: () => void = () => undefined) {
  return createStore<DockState>()((set) => ({
    tabs: [],
    active: null,
    jobs: false,
    open: (tab) => {
      set((s) => ({
        tabs: s.tabs.some((t) => t.id === tab.id) ? s.tabs : [...s.tabs, tab],
        active: tab.id,
        jobs: false,
      }));
      onOpen();
    },
    close: (id) =>
      set((s) => {
        const i = s.tabs.findIndex((t) => t.id === id);
        if (i < 0) return s;
        const tabs = s.tabs.filter((t) => t.id !== id);
        const active = s.active === id ? (tabs[Math.min(i, tabs.length - 1)]?.id ?? null) : s.active;
        return { tabs, active };
      }),
    activate: (id) => set((s) => (s.tabs.some((t) => t.id === id) ? { active: id, jobs: false } : s)),
    showJobs: (jobs) => {
      set({ jobs });
      if (jobs) onOpen();
    },
  }));
}

/**
 * The dock of the running app: its tabs survive navigation because the state lives here. A collapsed dock opens
 * for what the user just asked to see.
 */
export const dockStore = createDockStore(() => {
  if (layoutStore.getState().dockCollapsed) layoutStore.getState().change({ dockCollapsed: false });
});

export function useDock(): DockState {
  return useStore(dockStore);
}

export function logTab(props: LogTabProps): DockTab {
  return {
    id: `logs:${props.cluster}/${props.namespace}/${props.pod}`,
    title: `Logs: ${props.pod}`,
    kind: 'logs',
    props,
  };
}

/** Every shell is its own tab: opening the same container twice gives two terminals. */
export function shellTab(props: ShellTabProps, serial: number): DockTab {
  return {
    id: `shell:${props.cluster}/${props.namespace}/${props.pod}/${props.container}/${serial}`,
    title: `Shell: ${props.pod}/${props.container}`,
    kind: 'shell',
    props,
  };
}
