import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

interface ClusterRoleState {
  /** The role picked for a cluster in this page, by cluster ID. */
  chosen: Record<string, string>;
  choose: (cluster: string, role: string) => void;
}

/** The roles the user picked for clusters that are not open yet. The server remembers the role once one opens. */
export const clusterRoleStore = createStore<ClusterRoleState>()((set) => ({
  chosen: {},
  choose: (cluster, role) => set((s) => ({ chosen: { ...s.chosen, [cluster]: role } })),
}));

export function useChosenRoles(): Record<string, string> {
  return useStore(clusterRoleStore, (s) => s.chosen);
}

/** The picked role, unless the cluster no longer allows it. */
export function allowedChoice(
  chosen: Record<string, string>,
  cluster: { id: string; roles?: string[] } | undefined,
): string | undefined {
  const role = cluster && chosen[cluster.id];
  return role !== undefined && cluster?.roles?.includes(role) ? role : undefined;
}
