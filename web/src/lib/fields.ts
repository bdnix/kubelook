import type { K8sObject } from '../state/live';

/**
 * A view names the fields it reads, and the server sends nothing else of an object. A field is a dotted path, in which a
 * backslash escapes a dot of a key. It leads through arrays: `spec.containers.image` is the image of every container. A
 * path that ends in `#` is the shape alone: every key or element, without its value.
 */
export type Field = string;

/** The server always sends these. */
const ALWAYS: Field[] = [
  'apiVersion',
  'kind',
  'metadata.name',
  'metadata.namespace',
  'metadata.uid',
  'metadata.creationTimestamp',
  'metadata.deletionTimestamp',
];

export const escapeKey = (key: string): string => key.replace(/[\\.]/g, '\\$&');

/** The field of one key that may contain dots, such as an annotation. */
export const fieldOf = (path: string, key: string): Field => `${path}.${escapeKey(key)}`;

export const labelField = (key: string): Field => fieldOf('metadata.labels', key);
export const annotationField = (key: string): Field => fieldOf('metadata.annotations', key);

export const mergeFields = (...sets: (readonly Field[] | undefined)[]): Field[] =>
  [...new Set(sets.flatMap((s) => s ?? []))].sort();

/** Whether the fields contain everything at `path`. */
export function covers(fields: readonly Field[], path: Field): boolean {
  return [...ALWAYS, ...fields].some((f) => path === f || (!f.endsWith('#') && path.startsWith(`${f}.`)));
}

/** The field that a path of a filter reads, such as `spec.containers[*].image`. */
export const filterField = (path: string): Field => path.replace(/\[[^\]]*\]/g, '');

interface Selection {
  whole: boolean;
  shape: boolean;
  keys: Map<string, Selection>;
}

const empty = (): Selection => ({ whole: false, shape: false, keys: new Map() });

const segments = (path: string) =>
  (path.match(/(?:\\.|[^.\\])+/g) ?? []).map((s) => s.replace(/\\(.)/g, '$1'));

function cut(n: Selection, v: unknown): unknown {
  if (n.whole) return v;
  if (Array.isArray(v)) {
    const each = { ...n, shape: false };
    return v.map((e) => (n.keys.size > 0 ? (cut(each, e) ?? null) : null));
  }
  if (v === null || typeof v !== 'object') return undefined;
  const from = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (n.shape) for (const k of Object.keys(from)) out[k] = null;
  for (const [k, sub] of n.keys) {
    const part = k in from ? cut(sub, from[k]) : undefined;
    if (part !== undefined) out[k] = part;
  }
  return out;
}

/** What the server sends of an object: the demo and the tests play the server with it. */
export function selectFields(object: K8sObject, fields: readonly Field[] | undefined): K8sObject {
  if (!fields || fields.length === 0) return object;
  const root = empty();
  for (const f of [...ALWAYS, ...fields]) {
    let n = root;
    for (const s of segments(f.replace(/#$/, ''))) {
      const next = n.keys.get(s) ?? empty();
      n.keys.set(s, next);
      n = next;
    }
    if (f.endsWith('#')) n.shape = true;
    else n.whole = true;
  }
  return cut(root, object) as K8sObject;
}
