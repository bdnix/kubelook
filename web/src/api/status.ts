import { useQuery } from '@tanstack/react-query';
import { useApi } from './context';

/** What `GET /api/v1/status` says about the services the server depends on. */
export interface ServerStatus {
  vault: { configured: boolean; reachable: boolean; since: string | null };
  /** The version of the kubeconfigs on this computer (`kubelook local` only). */
  kubeconfigs?: number;
}

export const STATUS_POLL_MS = 15_000;
/** How soon a change of a kubeconfig is seen. The server is on the same computer, and only looks at its files. */
export const LOCAL_STATUS_POLL_MS = 3_000;

const isLocal = (status: ServerStatus | undefined) => status?.kubeconfigs !== undefined;

/** The server's status, polled every 15 s, or every 3 s and when the user comes back to the tab on their own computer. A failed poll keeps the last answer. */
export function useStatus() {
  const api = useApi();
  return useQuery({
    queryKey: ['status'],
    queryFn: () => api.get<ServerStatus>('/status'),
    refetchInterval: (query) => (isLocal(query.state.data) ? LOCAL_STATUS_POLL_MS : STATUS_POLL_MS),
    refetchOnWindowFocus: (query) => isLocal(query.state.data),
    retry: false,
  });
}
