import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useApi } from '../../api/context';
import { useMe } from '../../api/me';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { Field } from '../../components/Field';
import { Select } from '../../components/Select';
import { vaultStatusStore, type VaultStatus } from '../../state/vaultStatus';
import { useVaultStore } from './context';
import { errorText } from './errors';

/** The ID of the copy of a Vault's token in this browser. */
export const vaultCopyId = (vaultId: string) => `vault:${vaultId}`;

/**
 * Adds the token of a Vault, or a new token of one the user already has. The token goes to the server once and is never
 * kept here: not in a query (no mutation cache), not in storage, not in the URL. Only the server's sealed copy is saved.
 */
export function VaultTokenForm({ vault, onAdded }: { vault?: VaultStatus; onAdded?: () => void } = {}) {
  const api = useApi();
  const store = useVaultStore();
  const queryClient = useQueryClient();
  const me = useMe();
  const server = me.state === 'signedIn' ? me.me.vault : undefined;
  const allowed = server?.allowedAddresses ?? [];

  const [entered, setEntered] = useState<string>();
  const [token, setToken] = useState('');
  const [roles, setRoles] = useState(vault?.roles?.join(', ') ?? '');
  const [mountPrefix, setMountPrefix] = useState(vault?.mountPrefix ?? '');
  const [credsNamespace, setCredsNamespace] = useState(vault?.credsNamespace ?? '');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const moreId = useId();

  const address = vault?.address ?? entered ?? (server?.address || allowed[0] || '');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const names = roles.split(/[\s,]+/).filter((r) => r !== '');
    try {
      const { sealed, vault: status } = await api.post<{ sealed: string; vault: VaultStatus }>(
        '/credentials/vault',
        {
          address,
          token,
          ...(names.length > 0 && { roles: names }),
          ...(mountPrefix.trim() !== '' && { mountPrefix }),
          ...(credsNamespace.trim() !== '' && { credsNamespace }),
        },
      );
      await store.put({
        id: vaultCopyId(status.id),
        kind: 'vault_token',
        label: status.label,
        sealed,
        savedAt: new Date(Date.now()).toISOString(),
      });
      vaultStatusStore.getState().set(status);
      setToken('');
      await queryClient.invalidateQueries({ queryKey: ['clusters'] });
      onAdded?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="kl-form"
      onSubmit={(e) => void submit(e)}
      aria-label={vault ? `New token for ${vault.label}` : 'Add a Vault token'}
    >
      {!vault &&
        (allowed.length > 0 ? (
          <Select label="Vault address" value={address} options={allowed} onChange={setEntered} />
        ) : (
          <Field
            label="Vault address"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://vault.example.org"
            value={address}
            onChange={(e) => setEntered(e.target.value)}
          />
        ))}
      <Field
        label={vault ? 'New token' : 'Vault token'}
        type="password"
        autoComplete="off"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        hint="Kubelook keeps the token for this session only. An encrypted copy can be saved in this browser."
      />
      <div>
        <Button
          kind="subtle"
          aria-expanded={more}
          aria-controls={more ? moreId : undefined}
          icon={more ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
          onClick={() => setMore(!more)}
        >
          My Vault is set up differently
        </Button>
        {more && (
          <div id={moreId} className="kl-form kl-more">
            <p className="kl-dim">
              Fill these in only when clusters are missing without them. Whoever runs the Vault knows.
            </p>
            <Field
              label="Role names"
              hint="Separated by commas. Empty: Kubelook looks them up where your token may."
              placeholder="viewer, admin"
              autoComplete="off"
              value={roles}
              onChange={(e) => setRoles(e.target.value)}
            />
            <Field
              label="Path of the clusters"
              hint="The Kubernetes secrets engines below this path are the clusters."
              placeholder={server?.mountPrefix}
              autoComplete="off"
              value={mountPrefix}
              onChange={(e) => setMountPrefix(e.target.value)}
            />
            <Field
              label="Namespace for service accounts"
              hint="Where Vault makes the temporary service accounts. It must exist in every cluster."
              placeholder={server?.credsNamespace}
              autoComplete="off"
              value={credsNamespace}
              onChange={(e) => setCredsNamespace(e.target.value)}
            />
          </div>
        )}
      </div>
      <ErrorText message={error} />
      <Button kind="primary" type="submit" disabled={busy || token === '' || address.trim() === ''}>
        {vault ? 'Use the new token' : 'Add Vault token'}
      </Button>
    </form>
  );
}
