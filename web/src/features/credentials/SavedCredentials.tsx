import { Section } from '../../components/Page';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../../api/context';
import { Button } from '../../components/Button';
import { useVaultStatus } from '../../state/vaultStatus';
import { useVaultStore } from './context';
import type { SavedCredential } from './vaultStore';
import { vaultCopyId } from './VaultTokenForm';

const KIND_NAMES = { vault_token: 'Vault token', kubeconfig: 'Kubeconfig' } as const;

/**
 * The settings section that lists the credentials saved in this browser and removes them: kubeconfigs, and the tokens
 * of Vaults that could not be reached. The other Vaults are in the section above.
 */
export function SavedCredentials() {
  const api = useApi();
  const store = useVaultStore();
  const queryClient = useQueryClient();
  const { vaults } = useVaultStatus();
  const [items, setItems] = useState<SavedCredential[] | undefined>();

  const reload = useCallback(async () => setItems(await store.list()), [store]);
  useEffect(() => {
    void reload();
  }, [reload, vaults]);
  const shown = items?.filter((i) => !vaults.some((v) => vaultCopyId(v.id) === i.id));

  async function remove(item: SavedCredential) {
    try {
      await api.delete(
        item.kind === 'vault_token'
          ? `/credentials/vault/${encodeURIComponent(item.id.replace(/^vault:/, ''))}`
          : `/credentials/kubeconfig/${encodeURIComponent(item.label)}`,
      );
    } catch {
      // The session may already be gone; the browser copy is removed regardless.
    }
    await store.remove(item.id);
    await queryClient.invalidateQueries({ queryKey: ['clusters'] });
    await reload();
  }

  return (
    <Section card title="Saved credentials">
      <p className="kl-dim">
        Removing deletes only the copy saved in this browser and the credential in your current session. Other
        browsers keep their own copies.
      </p>
      {shown?.length === 0 && <p>No {vaults.length > 0 && 'other '}credentials are saved in this browser.</p>}
      <ul className="kl-rows">
        {shown?.map((item) => (
          <li key={item.id} className="kl-row">
            <span className="kl-grow">
              <span className="kl-dim">{KIND_NAMES[item.kind]}</span> <span>{item.label}</span>{' '}
              <small>Saved {item.savedAt.slice(0, 10)}</small>
            </span>
            <Button aria-label={`Remove ${item.label}`} onClick={() => void remove(item)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
