import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

/** Which Vault, and what the user entered because it is not set up like the server's. */
export interface VaultSettings {
  address: string;
  roles?: string[];
  mountPrefix?: string;
  credsNamespace?: string;
}

/** What the server says about one Vault and the user's token of it (the `VaultStatus` of the credentials API). */
export interface VaultStatus extends VaultSettings {
  id: string;
  /** What people call it: the host of its address. */
  label: string;
  displayName: string;
  entityId: string;
  expiresAt: string | null;
  ttlSeconds: number;
  renewable: boolean;
  canRenew: boolean;
  neverExpires: boolean;
  warning: boolean;
  expired: boolean;
}

export interface VaultStatusState {
  /** The user's Vaults, in the order they were added. */
  vaults: VaultStatus[];
  /** Adds a Vault, or replaces what is known about it. */
  set: (status: VaultStatus) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export function createVaultStatusStore() {
  return createStore<VaultStatusState>()((set) => ({
    vaults: [],
    set: (status) =>
      set(({ vaults }) => ({
        vaults: vaults.some((v) => v.id === status.id)
          ? vaults.map((v) => (v.id === status.id ? status : v))
          : [...vaults, status],
      })),
    remove: (id) => set(({ vaults }) => ({ vaults: vaults.filter((v) => v.id !== id) })),
    clear: () => set({ vaults: [] }),
  }));
}

export const vaultStatusStore = createVaultStatusStore();

export function useVaultStatus(): VaultStatusState {
  return useStore(vaultStatusStore);
}
