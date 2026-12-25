import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../api/context';

/** Ends the session on the server, then asks for who is signed in again, which shows the sign-in page. */
export function useSignOut(): () => Promise<void> {
  const api = useApi();
  const queryClient = useQueryClient();
  return async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    }
  };
}
