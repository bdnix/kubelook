import { useQuery } from '@tanstack/react-query';
import { useApi } from '../../api/context';

export type ClusterState = 'closed' | 'open' | 'disconnected';

export interface ClusterEntry {
  id: string;
  name: string;
  roles?: string[];
  selectedRole?: string;
  state: ClusterState;
  server?: string;
  /** Changes when the server or the credentials do, in a kubeconfig of this computer (`kubelook local`). */
  revision?: number;
}

export interface Source {
  type: 'vault' | 'kubeconfig';
  /** The ID of the Vault. */
  vault?: string;
  label: string;
  status: 'ok' | 'unreachable' | 'expired';
  clusters: ClusterEntry[];
}

/** How often the list is asked for again while one of its Vaults cannot be reached. */
const RETRY_MS = 15_000;

/** The clusters of the session, by the credential they come from; `clusterRows` makes the one list the user sees. */
export function useClusters() {
  const api = useApi();
  return useQuery({
    queryKey: ['clusters'],
    queryFn: async () => (await api.get<{ sources: Source[] }>('/clusters')).sources,
    refetchInterval: (query) =>
      query.state.data?.some((s) => s.status === 'unreachable') ? RETRY_MS : false,
  });
}
