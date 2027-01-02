import { useMemo } from 'react';
import { ApiError, apiUrl } from '../../api/client';
import { useApi } from '../../api/context';
import { base64ToBytes } from '../../lib/bytes';

export interface FileTarget {
  cluster: string;
  namespace: string;
  pod: string;
  container: string;
}

export interface FileEntry {
  name: string;
  type: 'file' | 'dir' | 'link' | 'other';
  mode: string;
  size: number;
  modified: string;
  target?: string;
}

export interface FileStat {
  size: number;
  modified: string;
}

export interface FileContent {
  data: Uint8Array;
  binary: boolean;
  truncated: boolean;
  stat: FileStat;
}

export { ApiError as FileError };

export interface Files {
  list(path: string): Promise<{ entries: FileEntry[]; skipped: number }>;
  read(path: string): Promise<FileContent>;
  save(path: string, data: Uint8Array, expect: FileStat | undefined): Promise<FileStat>;
  remove(path: string, recursive: boolean): Promise<void>;
  /** Checks that the file or directory can be downloaded, and says where: a directory arrives as a tar archive. */
  download(path: string): Promise<{ url: string; name: string }>;
  /** `name` is the file name; without it `data` is a tar archive that is extracted in `dir`. */
  upload(dir: string, name: string | undefined, data: Uint8Array): Promise<void>;
}

/** The files of a container. Every call is a request of its own. */
export function useFiles({ cluster, namespace, pod, container }: FileTarget): Files {
  const api = useApi();
  return useMemo(() => {
    const at = (what: string, query: Record<string, string>) =>
      `/clusters/${encodeURIComponent(cluster)}/files${what}?${new URLSearchParams({ namespace, pod, container, ...query }).toString()}`;
    return {
      list: (path) => api.get(at('', { path })),
      async read(path) {
        const r = await api.get<Omit<FileContent, 'data'> & { data: string }>(at('/content', { path }));
        return { ...r, data: base64ToBytes(r.data) };
      },
      async save(path, data, expect) {
        const known = expect && { expectSize: String(expect.size), expectModified: expect.modified };
        return (await api.put<{ stat: FileStat }>(at('/content', { path, ...known }), data)).stat;
      },
      async remove(path, recursive) {
        await api.delete(at('', { path, ...(recursive && { recursive: 'true' }) }));
      },
      async download(path) {
        const { name } = await api.get<{ name: string }>(at('/download/check', { path }));
        return { url: apiUrl(at('/download', { path })), name };
      },
      async upload(dir, name, data) {
        await api.post(at('/upload', { path: dir, ...(name !== undefined && { name }) }), data);
      },
    };
  }, [api, cluster, namespace, pod, container]);
}
