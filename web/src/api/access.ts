import { useQuery } from '@tanstack/react-query';
import { useApi } from './context';

export interface AccessCheck {
  verb: string;
  group: string;
  resource: string;
  subresource?: string;
  namespace?: string;
  name?: string;
}

export interface AccessResult {
  allowed: boolean;
  reason?: string;
}

/** The most checks the server takes in one request (`kube.MaxChecks`). A cluster with many custom kinds needs more. */
const MAX_CHECKS = 100;

/** Asks what the user may do (`POST /clusters/{cluster}/access`); results come back in the order of `checks`. */
export function useAccess(cluster: string, checks: AccessCheck[], enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['access', cluster, checks],
    queryFn: async () => {
      const batches: AccessCheck[][] = [];
      for (let i = 0; i < checks.length; i += MAX_CHECKS) batches.push(checks.slice(i, i + MAX_CHECKS));
      const answers = await Promise.all(
        batches.map((batch) =>
          api.post<{ results: AccessResult[] }>(`/clusters/${encodeURIComponent(cluster)}/access`, {
            checks: batch,
          }),
        ),
      );
      return answers.flatMap((a) => a.results);
    },
    enabled: enabled && checks.length > 0,
    staleTime: 60_000,
  });
}
