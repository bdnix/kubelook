import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/context';
import { useSocket } from '../../ws/context';

/**
 * Keeps the page connected while it is visible, which is how the server knows that the session is in use, and shows the
 * sign-in page when the session has ended.
 */
export function useConnection(): void {
  const api = useApi();
  const queries = useQueryClient();
  const socket = useSocket();
  useEffect(() => {
    const signedOut = () => void queries.invalidateQueries({ queryKey: ['me'] });
    const offEnded = socket.onSessionEnded(signedOut);
    // A browser does not say why a connection was refused, so the server is asked. It may just not be there.
    const offRefused = socket.onRefused(() => {
      api.get('/me').catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) signedOut();
      });
    });
    socket.connect();
    return () => {
      offEnded();
      offRefused();
    };
  }, [api, queries, socket]);
}
