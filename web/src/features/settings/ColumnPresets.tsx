import { IconArrowDown, IconArrowUp } from '@tabler/icons-react';
import { Checkbox, Select } from '../../components/Select';
import { useState } from 'react';
import { Button, IconButton } from '../../components/Button';
import { knownKinds } from '../../kinds/registry';
import { applyPreset, movePreset, presetKey, togglePreset } from './columnPreset';

export interface ColumnPresetsProps {
  presets: Record<string, string[]>;
  onChange: (presets: Record<string, string[]>) => void;
}

/** Chooses, per kind, which columns the lists show and in which order. */
export function ColumnPresets({ presets, onChange }: ColumnPresetsProps) {
  const kinds = knownKinds();
  const [selected, setSelected] = useState('');
  const kind = kinds.find((k) => presetKey(k.group, k.kind) === selected);
  const key = kind ? presetKey(kind.group, kind.kind) : '';
  const all = kind?.columns.map((c) => c.id) ?? [];
  const preset = presets[key];
  const visible = applyPreset(kind?.columns ?? [], preset).map((c) => c.id);
  const hidden = all.filter((id) => !visible.includes(id));
  const title = (id: string) => kind?.columns.find((c) => c.id === id)?.title ?? id;
  const set = (ids: string[]) => onChange({ ...presets, [key]: ids });
  const reset = () => {
    const { [key]: _removed, ...rest } = presets;
    void _removed;
    onChange(rest);
  };

  return (
    <div className="kl-section">
      <Select
        label="Kind"
        w={260}
        value={selected}
        onChange={setSelected}
        options={[
          { value: '', label: 'Choose a kind' },
          ...kinds.map((k) => ({ value: presetKey(k.group, k.kind), label: k.title })),
        ]}
      />
      {kind && (
        <>
          <ul className="kl-rows" aria-label="Columns">
            {[...visible, ...hidden].map((id) => {
              const shown = visible.includes(id);
              return (
                <li key={id} className="kl-row">
                  <span className="kl-grow">
                    <Checkbox
                      label={title(id)}
                      checked={shown}
                      onChange={() => set(togglePreset(all, preset, id))}
                    />
                  </span>
                  {shown && (
                    <>
                      <IconButton
                        label={`Move ${title(id)} up`}
                        icon={<IconArrowUp size={14} />}
                        onClick={() => set(movePreset(all, preset, id, -1))}
                      />
                      <IconButton
                        label={`Move ${title(id)} down`}
                        icon={<IconArrowDown size={14} />}
                        onClick={() => set(movePreset(all, preset, id, 1))}
                      />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div>
            <Button disabled={preset === undefined} onClick={reset}>
              Reset columns
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
