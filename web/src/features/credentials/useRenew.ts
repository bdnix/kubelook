import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useApi } from '../../api/context';
import { vaultStatusStore, type VaultStatus } from '../../state/vaultStatus';
import { errorText } from './errors';

/** Renews the token of a Vault. The console never does this on its own. */
export function useRenew(id: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  async function renew() {
    setError(undefined);
    try {
      const { vault } = await api.post<{ vault: VaultStatus }>(`/credentials/vault/${id}/renew`);
      vaultStatusStore.getState().set(vault);
      await queryClient.invalidateQueries({ queryKey: ['clusters'] });
    } catch (err) {
      setError(errorText(err));
    }
  }
  return { renew, error };
}
