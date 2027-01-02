import { Button as MantineButton, Popover, Stack, Text } from '@mantine/core';
import { usePopup } from '../../lib/usePopup';
import { IconChevronDown } from '@tabler/icons-react';
import { useSettings } from '../../api/settings';
import { Button } from '../../components/Button';
import { Checkbox } from '../../components/Select';
import { listFields } from '../../kinds/columns';
import { namespacesKind } from '../../kinds/core/cluster';
import { useLive } from '../../state/useLive';

/** Chooses the namespaces a cluster's lists show; the choice is saved per cluster in the user's settings. */
export function NamespaceFilter({ cluster }: { cluster: string }) {
  const { settings, update } = useSettings();
  const popup = usePopup();
  // The names are watched only while the list is open: a closed filter costs no watch.
  const live = useLive(
    popup.opened
      ? {
          cluster,
          group: '',
          version: 'v1',
          resource: 'namespaces',
          namespace: '',
          fields: listFields(namespacesKind),
        }
      : undefined,
  );
  const selected = settings?.namespaceFilters[cluster] ?? [];
  const names = live.items
    .map((o) => String((o.metadata as { name?: unknown } | undefined)?.name ?? ''))
    .filter((n) => n !== '')
    .sort();
  const summary =
    selected.length === 0
      ? 'all'
      : selected.length <= 3
        ? selected.join(', ')
        : `${selected.length} selected`;
  const save = (next: string[]) =>
    void update((s) => {
      const { [cluster]: _old, ...rest } = s.namespaceFilters;
      void _old;
      return { ...s, namespaceFilters: next.length === 0 ? rest : { ...rest, [cluster]: next } };
    });
  const toggle = (name: string) =>
    save(selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name]);

  return (
    <Popover {...popup} position="bottom-end" width={260} shadow="md" trapFocus>
      <Popover.Target>
        <MantineButton
          variant="default"
          h={32}
          px={10}
          aria-label={`Namespaces: ${summary}`}
          onClick={() => popup.onChange(!popup.opened)}
          leftSection={
            <Text size="xs" c="dimmed">
              Namespaces
            </Text>
          }
          rightSection={<IconChevronDown size={14} />}
          fw={500}
        >
          <Text size="sm" maw={180} truncate>
            {summary}
          </Text>
        </MantineButton>
      </Popover.Target>
      <Popover.Dropdown aria-label="Choose namespaces" p="sm">
        <Stack role="group" aria-label="Namespaces" gap="sm">
          <Stack gap={8} mah={320} style={{ overflowY: 'auto' }}>
            {names.map((n) => (
              <Checkbox key={n} label={n} checked={selected.includes(n)} onChange={() => toggle(n)} />
            ))}
          </Stack>
          <Button disabled={selected.length === 0} onClick={() => save([])}>
            Clear selection
          </Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
