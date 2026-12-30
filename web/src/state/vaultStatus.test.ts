import { describe, expect, it } from 'vitest';
import { createVaultStatusStore, type VaultStatus } from './vaultStatus';

const status: VaultStatus = {
  id: 'main',
  label: 'vault.example.com',
  address: 'https://vault.example.com',
  displayName: 'ada',
  entityId: 'e1',
  expiresAt: '2026-11-14T12:30:00Z',
  ttlSeconds: 1800,
  renewable: true,
  canRenew: true,
  neverExpires: false,
  warning: false,
  expired: false,
};

describe('vault status store', () => {
  it('holds one status per Vault: added, replaced, removed and cleared', () => {
    const store = createVaultStatusStore();
    const vaults = () => store.getState().vaults;
    const other = { ...status, id: 'eu', label: 'eu.example.com' };
    expect(vaults()).toEqual([]);
    store.getState().set(status);
    store.getState().set(other);
    store.getState().set({ ...status, ttlSeconds: 60 });
    expect(vaults()).toEqual([{ ...status, ttlSeconds: 60 }, other]);
    store.getState().remove('main');
    expect(vaults()).toEqual([other]);
    store.getState().clear();
    expect(vaults()).toEqual([]);
  });
});
