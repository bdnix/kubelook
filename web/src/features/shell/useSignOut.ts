import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../api/context';
import { useJobStore } from '../jobs/useJobs';

/** Ends the session on the server, then asks for who is signed in again, which shows the sign-in page. */
export function useSignOut(): () => Promise<void> {
  const api = useApi();
  const queryClient = useQueryClient();
  const jobs = useJobStore();
  return async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      jobs.clear();
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    }
  };
}
