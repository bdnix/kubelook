import { TextInput } from '@mantine/core';
import {
  IconDownload,
  IconFile,
  IconFileUnknown,
  IconFolder,
  IconLink,
  IconSearch,
  IconTrash,
} from '@tabler/icons-react';
import { DataTable } from '../../components/Page';
import { useState } from 'react';
import { IconButton } from '../../components/Button';
import { humanSize } from '../../lib/bytes';
import type { FileEntry } from './useFiles';

const TYPES: Record<FileEntry['type'], { Icon: typeof IconFile; label: string }> = {
  file: { Icon: IconFile, label: 'File' },
  dir: { Icon: IconFolder, label: 'Directory' },
  link: { Icon: IconLink, label: 'Link' },
  other: { Icon: IconFileUnknown, label: 'Special file' },
};

export interface FileListProps {
  entries: FileEntry[];
  onOpen: (entry: FileEntry) => void;
  onDownload: (entry: FileEntry) => void;
  onDelete: (entry: FileEntry) => void;
}

/** The entries of a directory, with a filter box. Cluster text is shown as text only. */
export function FileList({ entries, onOpen, onDownload, onDelete }: FileListProps) {
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const shown = needle === '' ? entries : entries.filter((e) => e.name.toLowerCase().includes(needle));
  return (
    <div className="kl-section">
      <TextInput
        type="search"
        w={240}
        aria-label="Filter files"
        placeholder="Filter files"
        leftSection={<IconSearch size={14} />}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <DataTable label="Files">
        <thead>
          <tr>
            <th>Name</th>
            <th>Mode</th>
            <th>Size</th>
            <th>Modified</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => {
            const kind = TYPES[e.type];
            return (
              <tr key={e.name}>
                <td>
                  <kind.Icon
                    size={16}
                    stroke={1.75}
                    role="img"
                    aria-label={kind.label}
                    style={{ verticalAlign: '-3px', marginInlineEnd: 6 }}
                  />
                  <button type="button" className="kl-link" onClick={() => onOpen(e)}>
                    {e.name}
                  </button>
                  {e.target !== undefined && <span>{` → ${e.target}`}</span>}
                </td>
                <td>{e.mode}</td>
                <td>{e.type === 'dir' ? '' : humanSize(e.size)}</td>
                <td>{e.modified}</td>
                <td>
                  <span className="kl-row">
                    <IconButton
                      label={`Download ${e.name}`}
                      icon={<IconDownload size={16} />}
                      onClick={() => onDownload(e)}
                    />
                    <IconButton
                      kind="danger"
                      label={`Delete ${e.name}`}
                      icon={<IconTrash size={16} />}
                      onClick={() => onDelete(e)}
                    />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      {shown.length === 0 && (
        <p className="kl-dim">
          {entries.length === 0 ? 'This directory is empty.' : 'No file matches the filter.'}
        </p>
      )}
    </div>
  );
}
