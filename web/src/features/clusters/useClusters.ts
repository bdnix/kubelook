import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

/** The clusters of the session, by the credential they come from; `clusterRows` makes the one list the user sees. */
export function useClusters() {
  const api = useApi();
  return useQuery({
    queryKey: ['clusters'],
    queryFn: async () => (await api.get<{ sources: Source[] }>('/clusters')).sources,
    staleTime: 60_000, // what changes it in this tab says so
  });
}

/** Asks the Vaults of the session again which clusters there are. Nothing but the user does. */
export function useRefreshClusters() {
  const api = useApi();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ sources: Source[] }>('/clusters/refresh')).sources,
    onSuccess: (sources) => queries.setQueryData(['clusters'], sources),
  });
}
