import { Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconBox } from '@tabler/icons-react';
import { EmptyState } from '../components/EmptyState';
import { Loading } from '../components/Loading';
import { UsageBar } from '../components/UsageBar';

const cores = (m: number) => `${(m / 1000).toFixed(1)} cores`;
const gib = (b: number) => `${b} GiB`;

/** Empty, loading and usage, as the components render them (approved in use on the pods screen). */
export function StatesSheet() {
  return (
    <Stack gap="lg">
      <EmptyState
        title="No pods in payments"
        icon={<IconBox size={24} stroke={1.5} />}
        actions={[{ label: 'Show all namespaces' }, { label: 'Create from YAML', primary: true }]}
      >
        Pods appear here when a Deployment, StatefulSet or Job starts them.
      </EmptyState>
      <SimpleGrid cols={2} spacing="lg">
        <Paper withBorder p="lg">
          <Text fw={600} mb="sm">
            Node node-a1
          </Text>
          <Stack gap="xs">
            <UsageBar label="CPU" used={2600} total={4000} format={cores} />
            <UsageBar label="Memory" used={13} total={16} format={gib} />
            <UsageBar label="Pods" used={23} total={0} format={String} />
          </Stack>
          <Text fw={600} mt="lg" mb="sm">
            In a table cell
          </Text>
          <Stack gap="xs">
            <UsageBar label="CPU of orders" used={34} total={100} format={String} compact />
            <UsageBar label="Memory of search-indexer" used={81} total={100} format={String} compact />
          </Stack>
        </Paper>
        <Paper withBorder p="lg">
          <Text fw={600} mb="sm">
            Loading
          </Text>
          <Loading />
          <Loading lines={6} />
        </Paper>
      </SimpleGrid>
    </Stack>
  );
}
