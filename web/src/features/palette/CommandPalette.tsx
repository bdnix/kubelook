import { Group, Kbd, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { Dialog } from '../../components/Dialog';
import { useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import './palette.css';
import { fuzzyScore, usePaletteItems, type PaletteItem } from './usePaletteItems';

function Palette({ items, onClose }: { items: PaletteItem[]; onClose: () => void }) {
  const navigate = useNavigate();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const shown = useMemo(
    () =>
      items
        .map((item) => ({ item, score: fuzzyScore(query, item.title) }))
        .filter((r) => r.score >= 0)
        .sort((a, b) => b.score - a.score)
        .map((r) => r.item),
    [items, query],
  );
  const current = Math.min(active, Math.max(shown.length - 1, 0));
  const go = (item: PaletteItem | undefined) => {
    if (!item) return;
    void navigate(item.path);
    onClose();
  };

  return (
    <Dialog title="Command palette" onClose={() => onClose()}>
      <TextInput
        placeholder="A page or a kind, such as pods"
        leftSection={<IconSearch size={14} />}
        data-autofocus
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown[current] ? `${listId}-${current}` : undefined}
        aria-label="Go to"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (shown.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((current + 1) % shown.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((current - 1 + shown.length) % shown.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(shown[current]);
          }
        }}
      />
      <ul className="palette-results" id={listId} role="listbox" aria-label="Results">
        {shown.map((item, i) => (
          <li
            key={item.id}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === current}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => go(item)}
          >
            {item.title}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="kl-dim">Nothing matches.</p>}
    </Dialog>
  );
}

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

/**
 * The command palette and its hint in the top bar: a click, Ctrl+K or Cmd+K opens a list of the views and kinds of
 * the open cluster.
 */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const items = usePaletteItems();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <>
      <UnstyledButton className="palette-hint" aria-label="Search and go to" onClick={() => setOpen(true)}>
        <Group gap={8} wrap="nowrap">
          <IconSearch size={14} aria-hidden />
          <Text size="sm">Go to…</Text>
        </Group>
        <Kbd size="xs">{MAC ? '⌘ K' : 'Ctrl K'}</Kbd>
      </UnstyledButton>
      {open && <Palette items={items} onClose={() => setOpen(false)} />}
    </>
  );
}
