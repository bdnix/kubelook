import { Button, Group, Table, Text } from '@mantine/core';
import { IconStarFilled } from '@tabler/icons-react';
import { Link } from 'react-router';
import { EmptyState } from '../../components/EmptyState';
import { clusterPath } from '../../lib/paths';
import { clusterRows, rowName } from './clusterRows';
import './rail.css';
import type { ClusterState, Source } from './useClusters';

const STATES: Record<ClusterState, string> = {
  open: 'Connected',
  disconnected: 'Disconnected',
  closed: 'Not opened',
};

/** The clusters the user can open, in one table: favourites first, with a star. */
export function ClusterList({ sources, favourites }: { sources: Source[]; favourites: string[] }) {
  const rows = clusterRows(sources, favourites);
  if (rows.length === 0)
    return (
      <EmptyState
        title="Your credentials give access to no cluster."
        actions={[{ label: 'Settings', to: '/settings' }]}
      >
        {sources.some((s) => s.type === 'vault' && s.status === 'ok') &&
          'If your Vault should show some, open Settings, press New token beside it and then “My Vault is set up differently”.'}
      </EmptyState>
    );
  return (
    <Table aria-label="Clusters" maw={960} withTableBorder verticalSpacing={8} horizontalSpacing="md">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Cluster</Table.Th>
          <Table.Th>Connection</Table.Th>
          <Table.Td />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.cluster.id}>
            <Table.Th scope="row" fw={500}>
              <Group gap={6} wrap="nowrap">
                {r.cluster.name}
                {r.note && (
                  <Text span size="sm" c="dimmed">
                    ({r.note})
                  </Text>
                )}
                {r.favourite && (
                  <IconStarFilled size={12} role="img" aria-label="Favourite" className="rail-star" />
                )}
              </Group>
            </Table.Th>
            <Table.Td w={180}>
              <Group gap={8} wrap="nowrap">
                <span aria-hidden className={`dot dot-${r.cluster.state}`} />
                {STATES[r.cluster.state]}
              </Group>
            </Table.Td>
            <Table.Td w={180} ta="right">
              {r.vaultDown ? (
                <Text size="sm" c="dimmed">
                  {r.vaultDown} is unreachable
                </Text>
              ) : (
                <Button
                  component={Link}
                  to={clusterPath(r.cluster.id)}
                  variant="default"
                  size="xs"
                  aria-label={`Open ${rowName(r)}`}
                >
                  Open
                </Button>
              )}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
