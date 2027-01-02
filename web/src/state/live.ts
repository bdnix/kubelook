import { createStore } from 'zustand/vanilla';
import type { Field } from '../lib/fields';
import type { Channel, Socket } from '../ws/socket';

export type K8sObject = Record<string, unknown>;
export type LiveStatus = 'loading' | 'live' | 'paused' | 'error';

export interface LiveKey {
  cluster: string;
  /** The API group; `core` or empty for the core group. */
  group: string;
  version: string;
  resource: string;
  /** Empty for all namespaces. */
  namespace: string;
  /** Narrows the list, for example `metadata.name=web-1` for the details drawer. */
  fieldSelector?: string;
  /** What the view reads of each object; the server sends nothing else. Without it the objects are whole. */
  fields?: readonly Field[];
}

export interface LiveEntry {
  status: LiveStatus;
  items: K8sObject[];
  error?: { code: string; message: string };
}

export interface LiveState {
  entries: Record<string, LiveEntry>;
  /** Starts (or joins) the live list; returns the function that leaves it. */
  subscribe(key: LiveKey): () => void;
  /** Opens the lists of a cluster again that ended with an error: the user may see more now. */
  retry(cluster: string): void;
}

export const loadingEntry: LiveEntry = { status: 'loading', items: [] };

export function keyId(k: LiveKey): string {
  const id = [k.cluster, k.group || 'core', k.version, k.resource, k.namespace].join('|');
  return `${id}|${k.fieldSelector ?? ''}|${(k.fields ?? []).join(' ')}`;
}

function uidOf(o: K8sObject): string {
  const meta = (o.metadata ?? {}) as { uid?: unknown; namespace?: unknown; name?: unknown };
  if (typeof meta.uid === 'string') return meta.uid;
  return `${String(meta.namespace ?? '')}/${String(meta.name ?? '')}`;
}

const indexOf = (items: K8sObject[]) => new Map(items.map((o, i) => [uidOf(o), i]));

interface Sub {
  key: LiveKey;
  refs: number;
  channel: Channel | null;
  pending: K8sObject[] | null; // frames of a snapshot that is still arriving
  index: Map<string, number>;
  /** What changed since the last redraw, by uid; null for a deleted object. Only the newest state counts. */
  changes: Map<string, K8sObject | null>;
}

/** The list with the changes in it. */
function applyChanges(sub: Sub, before: K8sObject[]): K8sObject[] {
  const items = before.slice();
  const gone = new Set<number>();
  for (const [uid, obj] of sub.changes) {
    const at = sub.index.get(uid);
    if (obj === null) {
      if (at !== undefined) gone.add(at);
    } else if (at === undefined) {
      sub.index.set(uid, items.length);
      items.push(obj);
    } else {
      items[at] = obj;
    }
  }
  sub.changes.clear();
  if (gone.size === 0) return items;
  const left = items.filter((_, i) => !gone.has(i));
  sub.index = indexOf(left);
  return left;
}

/** Runs the redraw later; what changes until then is part of it. */
export type Schedule = (redraw: () => void) => void;

/** The least time between two redraws. A list that changes all the time is not read faster than this. */
export const REDRAW_MS = 250;

/** The first change is drawn at once, with the next frame; those that follow are drawn together. */
export function paced(): Schedule {
  let last = -REDRAW_MS;
  return (redraw) => {
    const draw = () =>
      requestAnimationFrame(() => {
        last = performance.now();
        redraw();
      });
    const wait = last + REDRAW_MS - performance.now();
    if (wait <= 0) draw();
    else setTimeout(draw, wait);
  };
}

/** The live lists of the open views. Two views of the same list share one channel. */
export function createLiveStore(socket: Socket, schedule: Schedule = paced()) {
  const subs = new Map<string, Sub>();

  const store = createStore<LiveState>()((set, get) => {
    const update = (id: string, patch: (e: LiveEntry) => LiveEntry) =>
      set((s) => ({ entries: { ...s.entries, [id]: patch(s.entries[id] ?? loadingEntry) } }));

    let due = false;
    const redraw = () => {
      due = false;
      const changed = [...subs].filter(([, sub]) => sub.changes.size > 0);
      if (changed.length === 0) return;
      set((s) => ({
        entries: {
          ...s.entries,
          ...Object.fromEntries(
            changed.map(([id, sub]) => {
              const e = s.entries[id] ?? loadingEntry;
              return [id, { ...e, items: applyChanges(sub, e.items) }];
            }),
          ),
        },
      }));
    };

    const onFrame = (id: string, key: LiveKey, sub: Sub, type: string, data: unknown) => {
      const d = (data ?? {}) as Record<string, unknown>;
      switch (type) {
        case 'snapshot': {
          const items = Array.isArray(d.items) ? (d.items as K8sObject[]) : [];
          sub.pending = [...(sub.pending ?? []), ...items];
          if (d.more === true) return;
          const all = sub.pending;
          sub.pending = null;
          sub.index = indexOf(all);
          sub.changes.clear();
          update(id, () => ({ status: 'live', items: all }));
          return;
        }
        case 'event': {
          const obj = d.object as K8sObject | undefined;
          if (!obj) return;
          // Changes come one by one, many at a time: they are drawn together.
          sub.changes.set(uidOf(obj), d.type === 'DELETED' ? null : obj);
          if (!due) {
            due = true;
            schedule(redraw);
          }
          return;
        }
        case 'paused':
          update(id, (e) => ({ ...e, status: 'paused' }));
          return;
        case 'error':
          update(id, (e) => ({
            ...e,
            status: 'error',
            error: {
              code: String(d.code ?? 'internal'),
              message: String(d.message ?? 'Something went wrong.'),
            },
          }));
          return;
        case 'closed':
          // The server dropped the channel (a browser that could not keep up): start over.
          if (d.reason === 'slow_consumer') open(id, key, sub);
          return;
      }
    };

    const open = (id: string, key: LiveKey, sub: Sub) => {
      sub.pending = null;
      sub.index = new Map();
      sub.changes.clear();
      update(id, () => ({ status: 'loading', items: [] }));
      sub.channel = socket.open(
        'watch.open',
        {
          cluster: key.cluster,
          group: key.group || 'core',
          version: key.version,
          resource: key.resource,
          namespace: key.namespace,
          ...(key.fieldSelector ? { fieldSelector: key.fieldSelector } : {}),
          ...(key.fields && key.fields.length > 0 ? { fields: key.fields } : {}),
        },
        { onFrame: (type, data) => onFrame(id, key, sub, type, data) },
      );
    };

    return {
      entries: {},
      retry(cluster) {
        for (const [id, sub] of subs)
          if (sub.key.cluster === cluster && get().entries[id]?.status === 'error') open(id, sub.key, sub);
      },
      subscribe(key) {
        const id = keyId(key);
        let sub = subs.get(id);
        if (!sub) {
          sub = { key, refs: 0, channel: null, pending: null, index: new Map(), changes: new Map() };
          subs.set(id, sub);
          open(id, key, sub);
        }
        sub.refs++;
        const joined = sub;
        let left = false;
        return () => {
          if (left) return;
          left = true;
          joined.refs--;
          if (joined.refs > 0) return;
          joined.channel?.close();
          subs.delete(id);
          set((s) => ({ entries: Object.fromEntries(Object.entries(s.entries).filter(([k]) => k !== id)) }));
        };
      },
    };
  });
  return store;
}

export type LiveStore = ReturnType<typeof createLiveStore>;
