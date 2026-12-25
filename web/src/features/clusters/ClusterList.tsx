import { Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useId } from 'react';
import { Link } from 'react-router';
import { clusterPath } from '../../lib/paths';
import { allowedChoice, useChosenRoles } from '../../state/clusterRole';
import './rail.css';
import type { ClusterEntry, ClusterState, Source } from './useClusters';

const STATES: Record<ClusterState, string> = {
  open: 'Connected',
  disconnected: 'Disconnected',
  closed: 'Not opened',
};

interface Row {
  cluster: ClusterEntry;
  vault: boolean;
}

/** The clusters the user can open: favourites first, then one table per credential source. */
export function ClusterList({
  sources,
  favourites,
  vaultUnreachable = false,
}: {
  sources: Source[];
  favourites: string[];
  /** Closed Vault clusters cannot be opened while Vault is down. */
  vaultUnreachable?: boolean;
}) {
  const id = useId();
  const chosen = useChosenRoles();
  const rows = (s: Source): Row[] => s.clusters.map((cluster) => ({ cluster, vault: s.type === 'vault' }));
  const isFavourite = (r: Row) => favourites.includes(r.cluster.id);
  const groups = [
    { key: 'favourites', title: 'Favourites', rows: sources.flatMap(rows).filter(isFavourite) },
    ...sources.map((s) => ({
      key: `${s.type}:${s.label}`,
      title: s.label,
      rows: rows(s).filter((r) => !isFavourite(r)),
    })),
  ].filter((g) => g.rows.length > 0);

  const row = ({ cluster: c, vault }: Row) => (
    <Table.Tr key={c.id}>
      <Table.Th scope="row" fw={500}>
        {c.name}
      </Table.Th>
      <Table.Td w={180}>
        <Group gap={8} wrap="nowrap">
          <span aria-hidden className={`dot dot-${c.state}`} />
          {STATES[c.state]}
        </Group>
      </Table.Td>
      <Table.Td w={220}>
        {vault &&
          ((c.state === 'open' ? undefined : allowedChoice(chosen, c)) ?? c.selectedRole ?? c.roles?.[0])}
      </Table.Td>
      <Table.Td w={180} ta="right">
        {vault && vaultUnreachable && c.state === 'closed' ? (
          <Text size="sm" c="dimmed">
            Vault is unreachable
          </Text>
        ) : (
          <Button
            component={Link}
            to={clusterPath(c.id)}
            variant="default"
            size="xs"
            aria-label={`Open ${c.name}`}
          >
            Open
          </Button>
        )}
      </Table.Td>
    </Table.Tr>
  );

  return (
    <Stack gap="xl" maw={960}>
      {groups.map((g, i) => (
        <section key={g.key}>
          <Title order={2} size="h5" mb="xs" id={`${id}-${i}`}>
            {g.title}
          </Title>
          <Table aria-labelledby={`${id}-${i}`} withTableBorder verticalSpacing={8} horizontalSpacing="md">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Cluster</Table.Th>
                <Table.Th>Connection</Table.Th>
                <Table.Th>Role</Table.Th>
                <Table.Td />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>{g.rows.map(row)}</Table.Tbody>
          </Table>
        </section>
      ))}
    </Stack>
  );
}
