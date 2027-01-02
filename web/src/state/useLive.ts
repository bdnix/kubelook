import { createContext, useContext, useEffect } from 'react';
import { useStore } from 'zustand';
import { appSocket } from '../ws/context';
import { createLiveStore, keyId, loadingEntry, type LiveEntry, type LiveKey, type LiveStore } from './live';

let appStore: LiveStore | undefined;

/** The live store of the running app: one socket for the whole tab, created on first use. */
export function appLiveStore(): LiveStore {
  appStore ??= createLiveStore(appSocket());
  return appStore;
}

export const LiveContext = createContext<LiveStore | null>(null);

/** Opens the lists of a cluster again that ended with an error. */
export function useRetryLive(): (cluster: string) => void {
  const store = useContext(LiveContext) ?? appLiveStore();
  return store.getState().retry;
}

/** Subscribes the component to the live list of `key` for as long as it is mounted. */
export function useLive(key: LiveKey | undefined): LiveEntry {
  const store = useContext(LiveContext) ?? appLiveStore();
  const id = key ? keyId(key) : '';
  const entry = useStore(store, (s) => s.entries[id]);
  useEffect(() => {
    if (!key) return undefined;
    return store.getState().subscribe(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is compared by its id
  }, [store, id]);
  return entry ?? loadingEntry;
}
