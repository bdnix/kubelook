import { Field } from '../../components/Field';
import './filter.css';
import { useState } from 'react';
import { Button, IconButton } from '../../components/Button';
import { IconPencil, IconTrash } from '@tabler/icons-react';

export interface FilterSet {
  name: string;
  kind: string;
  query: string;
}

export interface SavedFiltersProps {
  kind: string;
  sets: FilterSet[];
  /** The query now in the bar: what "Save filter" stores. */
  query: string;
  onLoad: (query: string) => void;
  onSave: (set: FilterSet) => void;
  onRename: (oldName: string, newName: string) => void;
  onDelete: (name: string) => void;
}

/** The user's saved filter sets of one kind: load, save the current query, rename and delete. */
export function SavedFilters({ kind, sets, query, onLoad, onSave, onRename, onDelete }: SavedFiltersProps) {
  const mine = sets.filter((s) => s.kind === kind);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string>();
  const [newName, setNewName] = useState('');
  const taken = (n: string, except?: string) => mine.some((s) => s.name === n.trim() && s.name !== except);
  const clash = name.trim() !== '' && taken(name);
  return (
    <div className="saved-filters">
      {mine.length > 0 && (
        <ul className="kl-rows" aria-label="Saved filters">
          {mine.map((s) => (
            <li key={s.name} className="kl-row">
              {renaming === s.name ? (
                <>
                  <Field label="New name" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  <Button
                    disabled={newName.trim() === '' || taken(newName, s.name)}
                    onClick={() => {
                      onRename(s.name, newName.trim());
                      setRenaming(undefined);
                    }}
                  >
                    Rename
                  </Button>
                  <Button onClick={() => setRenaming(undefined)}>Cancel</Button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="kl-link kl-grow"
                    title={s.query}
                    aria-label={`Load ${s.name}`}
                    onClick={() => onLoad(s.query)}
                  >
                    {s.name}
                  </button>
                  <IconButton
                    icon={<IconPencil size={16} />}
                    label={`Rename ${s.name}`}
                    onClick={() => {
                      setRenaming(s.name);
                      setNewName(s.name);
                    }}
                  />
                  <IconButton
                    kind="danger"
                    icon={<IconTrash size={16} />}
                    label={`Delete ${s.name}`}
                    onClick={() => onDelete(s.name)}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      {clash && <p role="status">A filter with this name exists.</p>}
      <Button
        disabled={query.trim() === '' || name.trim() === '' || clash}
        onClick={() => {
          onSave({ name: name.trim(), kind, query });
          setName('');
        }}
      >
        Save filter
      </Button>
    </div>
  );
}
