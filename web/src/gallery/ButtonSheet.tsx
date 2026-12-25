import { Group, Paper, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { IconDots, IconPlayerPause, IconRefresh, IconTerminal2, IconTrash, IconX } from '@tabler/icons-react';
import type { CSSProperties } from 'react';
import { Button, IconButton, type ButtonKind } from '../components/Button';

const KINDS: ButtonKind[] = ['primary', 'secondary', 'danger', 'subtle'];
const STATES = ['Default', 'Hover', 'Focus', 'Disabled', 'Loading'] as const;
type State = (typeof STATES)[number];

// A still screenshot cannot hover or focus, so those two columns draw Mantine's own hover colour and focus ring.
const LOOK: Partial<Record<State, CSSProperties>> = {
  Hover: { background: 'var(--button-hover, var(--ai-hover, var(--mantine-color-default-hover)))' },
  Focus: { outline: '2px solid var(--mantine-primary-color-filled)', outlineOffset: 2 },
};

const label: Record<ButtonKind, string> = {
  primary: 'Save',
  secondary: 'Cancel',
  danger: 'Delete pod',
  subtle: 'Show YAML',
};

/** Every kind of button in every state, then buttons where they are used. */
export function ButtonSheet() {
  return (
    <Stack gap="xl">
      <Table withRowBorders={false} verticalSpacing="sm" w="auto">
        <Table.Thead>
          <Table.Tr>
            <Table.Th />
            {STATES.map((s) => (
              <Table.Th key={s}>
                <Text size="xs" c="dimmed" fw={600}>
                  {s}
                </Text>
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {KINDS.map((kind) => (
            <Table.Tr key={kind}>
              <Table.Td>
                <Text size="sm" fw={500}>
                  {kind}
                </Text>
              </Table.Td>
              {STATES.map((state) => (
                <Table.Td key={state}>
                  <Button
                    kind={kind}
                    disabled={state === 'Disabled'}
                    loading={state === 'Loading'}
                    style={LOOK[state]}
                  >
                    {label[kind]}
                  </Button>
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
          <Table.Tr>
            <Table.Td>
              <Text size="sm" fw={500}>
                icon
              </Text>
            </Table.Td>
            {STATES.map((state) => (
              <Table.Td key={state}>
                <IconButton
                  label="Actions"
                  icon={<IconDots size={16} />}
                  disabled={state === 'Disabled' || state === 'Loading'}
                  style={LOOK[state]}
                />
              </Table.Td>
            ))}
          </Table.Tr>
        </Table.Tbody>
      </Table>

      <Title order={3}>Where they are used</Title>
      <SimpleGrid cols={3} spacing="lg">
        <Paper withBorder p="md">
          <Text fw={600} mb={4}>
            Scale deployment web
          </Text>
          <Text size="sm" c="dimmed" mb="lg">
            3 replicas in namespace shop.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button>Cancel</Button>
            <Button kind="primary">Scale</Button>
          </Group>
        </Paper>
        <Paper withBorder p="md">
          <Text fw={600} mb={4}>
            Delete pod web-6f8d2c4b7-q9tll?
          </Text>
          <Text size="sm" c="dimmed" mb="lg">
            Its Deployment starts a new one.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button>Cancel</Button>
            <Button kind="danger" icon={<IconTrash size={14} />}>
              Delete pod
            </Button>
          </Group>
        </Paper>
        <Paper withBorder p="md">
          <Text fw={600} mb="sm">
            orders-7d4f9b6c5-x2kqp
          </Text>
          <Group gap="xs" mb="md">
            <Button kind="subtle" icon={<IconTerminal2 size={14} />}>
              Shell
            </Button>
            <Button kind="subtle" icon={<IconRefresh size={14} />}>
              Restart
            </Button>
            <Button kind="subtle" icon={<IconPlayerPause size={14} />}>
              Pause logs
            </Button>
          </Group>
          <Group gap={4}>
            <IconButton label="Close details" icon={<IconX size={16} />} />
            <IconButton label="Actions" icon={<IconDots size={16} />} kind="secondary" />
            <IconButton label="Delete" icon={<IconTrash size={16} />} kind="danger" />
          </Group>
        </Paper>
      </SimpleGrid>
    </Stack>
  );
}
