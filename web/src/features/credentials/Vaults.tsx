import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useApi } from '../../api/context';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { Section } from '../../components/Page';
import { toast } from '../../components/Toasts';
import { formatAge } from '../../lib/age';
import { useNow } from '../../lib/clock';
import { useVaultStatus, vaultStatusStore, type VaultStatus } from '../../state/vaultStatus';
import { useVaultStore } from './context';
import { useRenew } from './useRenew';
import { vaultCopyId, VaultTokenForm } from './VaultTokenForm';

function validity(v: VaultStatus, now: number): string {
  if (v.neverExpires) return 'the token never expires';
  const left = v.expiresAt === null ? 0 : Date.parse(v.expiresAt) - now;
  if (v.expired || left <= 0) return 'the token has expired';
  return `the token is valid for ${formatAge(new Date(now).toISOString(), now + left)}`;
}

/** The settings section with the user's Vaults: how long each token lasts, and renewing, replacing and removing it. */
export function Vaults() {
  const { vaults } = useVaultStatus();
  if (vaults.length === 0) return null;
  return (
    <Section card title="Vaults">
      <p className="kl-dim">
        A new token does not close open terminals, logs and editors. Removing a Vault closes its clusters.
      </p>
      <ul className="kl-rows">
        {vaults.map((v) => (
          <VaultRow key={v.id} vault={v} />
        ))}
      </ul>
    </Section>
  );
}

function VaultRow({ vault }: { vault: VaultStatus }) {
  const api = useApi();
  const store = useVaultStore();
  const queryClient = useQueryClient();
  const now = useNow(60_000);
  const { renew, error } = useRenew(vault.id);
  const [replacing, setReplacing] = useState(false);

  async function remove() {
    try {
      await api.delete(`/credentials/vault/${vault.id}`);
    } catch {
      // The session may already be gone; the browser copy is removed regardless.
    }
    await store.remove(vaultCopyId(vault.id));
    vaultStatusStore.getState().remove(vault.id);
    await queryClient.invalidateQueries({ queryKey: ['clusters'] });
  }

  return (
    <li>
      <div className="kl-row">
        <span className="kl-grow">
          {vault.label}
          <span className="kl-sub">
            {vault.displayName !== '' && `Signed in as ${vault.displayName}, `}
            {validity(vault, now)}
          </span>
        </span>
        {vault.canRenew && !vault.expired && (
          <Button aria-label={`Renew the token for ${vault.label}`} onClick={() => void renew()}>
            Renew
          </Button>
        )}
        <Button
          aria-label={`New token for ${vault.label}`}
          aria-expanded={replacing}
          onClick={() => setReplacing(!replacing)}
        >
          New token
        </Button>
        <Button aria-label={`Remove ${vault.label}`} onClick={() => void remove()}>
          Remove
        </Button>
      </div>
      <ErrorText message={error} />
      {replacing && (
        <VaultTokenForm
          vault={vault}
          onAdded={() => {
            setReplacing(false);
            toast({ title: `Replaced the token for ${vault.label}` });
          }}
        />
      )}
    </li>
  );
}
