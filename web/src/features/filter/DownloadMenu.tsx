import { stringify } from 'yaml';
import { ApiError } from '../../api/client';
import { Menu } from '../../components/Menu';
import { toast } from '../../components/Toasts';
import type { Filter } from '../../lib/filter/parse';
import { toKubectl } from '../../lib/filter/toJq';
import { browserSaveFile, type SaveFile } from '../../lib/saveFile';
import type { K8sObject } from '../../state/live';
import type { Clipboard } from '../actions/ConfirmDialog';

const browserClipboard: Clipboard = { writeText: (t) => navigator.clipboard.writeText(t) };

export const listJson = (items: K8sObject[]) =>
  JSON.stringify({ apiVersion: 'v1', kind: 'List', items }, null, 2) + '\n';

/** Says so when a file cannot be made. */
export const orToast = (made: Promise<void>) =>
  made.catch((e: unknown) =>
    toast({ title: e instanceof ApiError ? e.message : 'Something went wrong.', kind: 'error' }),
  );

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export interface DownloadMenuProps {
  cluster: string;
  kind: string;
  /** The resource name kubectl uses, such as `pods`. */
  resource: string;
  /** The namespace of the list; the empty string for all namespaces; null for a cluster-scoped kind. */
  namespace: string | null;
  /** The rows that match the filter. */
  objects: K8sObject[];
  /** Reads the whole objects behind the rows, which have only the fields of the list. */
  whole: (rows: K8sObject[]) => Promise<K8sObject[]>;
  filter: Filter;
  saveFile?: SaveFile;
  clipboard?: Clipboard;
  now?: () => Date;
}

/** Downloads the matching objects as YAML or JSON, or copies the kubectl command that lists them. */
export function DownloadMenu({
  cluster,
  resource,
  namespace,
  objects,
  whole,
  filter,
  saveFile = browserSaveFile,
  clipboard = browserClipboard,
  now = () => new Date(),
}: DownloadMenuProps) {
  const save = async (ext: 'yaml' | 'json') => {
    const found = await whole(objects);
    const text =
      ext === 'yaml' ? found.map((o) => stringify(o, { lineWidth: 0 })).join('---\n') : listJson(found);
    saveFile(`${cluster}-${resource}-${stamp(now())}.${ext}`, new TextEncoder().encode(text));
  };
  const copy = (tool: 'jq' | 'yq') => {
    void clipboard.writeText(toKubectl(filter, { resource, namespace }, tool));
  };
  return (
    <Menu
      label="Download matches"
      disabled={objects.length === 0}
      items={[
        { label: 'YAML', onClick: () => void orToast(save('yaml')) },
        { label: 'JSON', onClick: () => void orToast(save('json')) },
        { label: 'Copy as kubectl | jq', onClick: () => copy('jq') },
        { label: 'Copy as kubectl | yq', onClick: () => copy('yq') },
      ]}
    />
  );
}
