// When the user last did something in Kubelook, in any tab of this browser. Only the browser can know; the server asks for it
// with its ping, and ends the session when it was too long ago.

const KEY = 'kubelook.active';
/** Other tabs hear of it this often at most: writing at every mouse movement would be a waste. */
const SHARE_MS = 5_000;
const EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const;

export interface Activity {
  /** How long the user has done nothing, in milliseconds. */
  idleMs(): number;
  /** Calls `fn` when the user does something in this tab; returns the unsubscribe function. */
  subscribe(fn: () => void): () => void;
  dispose(): void;
}

export interface ActivityDeps {
  now: () => number;
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** Shared by the tabs; its failures (a full or blocked storage) leave each tab on its own. */
  storage: Pick<Storage, 'getItem' | 'setItem'>;
}

export function createActivity({ now, target, storage }: ActivityDeps): Activity {
  let last = now(); // somebody opened the page
  let shared = 0;
  const listeners = new Set<() => void>();
  const share = () => {
    if (last - shared < SHARE_MS) return;
    shared = last;
    try {
      storage.setItem(KEY, String(last));
    } catch {
      // this tab still knows
    }
  };
  const others = () => {
    try {
      const at = Number(storage.getItem(KEY));
      return Number.isFinite(at) ? Math.min(at, now()) : 0;
    } catch {
      return 0;
    }
  };
  const onUse = () => {
    last = now();
    share();
    listeners.forEach((fn) => fn());
  };
  share();
  for (const e of EVENTS) target.addEventListener(e, onUse, { passive: true, capture: true });
  return {
    idleMs: () => Math.max(0, now() - Math.max(last, others())),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      for (const e of EVENTS) target.removeEventListener(e, onUse, { capture: true });
      listeners.clear();
    },
  };
}

let appInstance: Activity | undefined;

/** The one of this tab, which starts to listen on first use. */
export function appActivity(): Activity {
  appInstance ??= createActivity({ now: () => Date.now(), target: window, storage: window.localStorage });
  return appInstance;
}
