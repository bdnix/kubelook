import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Code,
  Group,
  Menu,
  Modal,
  Notification,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Tabs,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconBox,
  IconCheck,
  IconCircleX,
  IconCopy,
  IconDots,
  IconEdit,
  IconFileText,
  IconLogout,
  IconPlugConnected,
  IconPlus,
  IconTerminal2,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { ReactNode } from 'react';

// The overlays and states of the pods screen mock (PodsScreen.tsx), for the owner to approve in use: the details
// drawer with its tabs, a banner and a toast; a row's action menu; the delete confirmation; empty; loading.

const POD = 'web-6f8d2c4b7-q9tll';
const instant = { duration: 0 };
const DRAWER_WIDTH = 620;

/** The action menu of a row, open. */
export function RowMenu({ name }: { name: string }) {
  return (
    <Menu opened position="bottom-end" width={200} withinPortal={false} transitionProps={instant} shadow="md">
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`Actions for ${name}`}>
          <IconDots size={16} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconFileText size={14} />}>View logs</Menu.Item>
        <Menu.Item leftSection={<IconTerminal2 size={14} />}>Open shell</Menu.Item>
        <Menu.Item leftSection={<IconPlugConnected size={14} />}>Port forward</Menu.Item>
        <Menu.Item leftSection={<IconEdit size={14} />}>Edit YAML</Menu.Item>
        <Menu.Item leftSection={<IconCopy size={14} />}>Copy name</Menu.Item>
        <Menu.Divider />
        <Menu.Item leftSection={<IconLogout size={14} />}>Evict</Menu.Item>
        <Menu.Item color="var(--kl-status-error)" leftSection={<IconTrash size={14} />}>
          Delete
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

/** The confirmation before deleting a pod. */
export function DeleteConfirm() {
  return (
    <Modal
      opened
      onClose={() => undefined}
      title={<Text fw={600}>Delete pod {POD}?</Text>}
      centered
      size={460}
      transitionProps={instant}
      overlayProps={{ backgroundOpacity: 0.45 }}
    >
      <Text size="sm" mb="xs">
        Its ReplicaSet <Code>web-6f8d2c4b7</Code> starts a replacement, so the pod&apos;s logs and files are
        lost.
      </Text>
      <Text size="sm" c="dimmed" mb="lg">
        Cluster prod, namespace shop.
      </Text>
      <Group justify="flex-end" gap="sm">
        <Button variant="default" data-autofocus>
          Cancel
        </Button>
        <Button color="red" leftSection={<IconTrash size={14} />}>
          Delete pod
        </Button>
      </Group>
    </Modal>
  );
}

/** What the list shows when the namespace has no pods. */
export function EmptyPods() {
  return (
    <Paper withBorder py={72}>
      <Stack align="center" gap="xs">
        <ThemeIcon variant="light" color="gray" size={48} radius="xl">
          <IconBox size={24} stroke={1.5} />
        </ThemeIcon>
        <Title order={4} mt="xs">
          No pods in payments
        </Title>
        <Text size="sm" c="dimmed" maw={380} ta="center">
          Pods appear here when a Deployment, StatefulSet or Job starts them.
        </Text>
        <Group gap="sm" mt="md">
          <Button variant="default">Show all namespaces</Button>
          <Button leftSection={<IconPlus size={14} />}>Create from YAML</Button>
        </Group>
      </Stack>
    </Paper>
  );
}

/** The list while its first page loads: the header is real, the rows are placeholders as wide as their columns. */
export function LoadingRows() {
  // Per column of the pods table: placeholder width and alignment, from the select box to the actions.
  const cells: [number, 'left' | 'right'][] = [
    [14, 'left'],
    [200, 'left'],
    [104, 'left'],
    [24, 'right'],
    [16, 'right'],
    [88, 'left'],
    [88, 'left'],
    [56, 'left'],
    [24, 'right'],
    [0, 'left'],
  ];
  return (
    <>
      {Array.from({ length: 8 }, (_, row) => (
        <Table.Tr key={row}>
          {cells.map(([w, align], col) => (
            <Table.Td key={col} h={37}>
              {w !== 0 && (
                <Skeleton
                  h={col === 0 ? 14 : 10}
                  w={w}
                  radius={col === 0 ? 'xs' : 'xl'}
                  ml={align === 'right' ? 'auto' : 0}
                />
              )}
            </Table.Td>
          ))}
        </Table.Tr>
      ))}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm">{children}</Text>
    </Box>
  );
}

/** The details drawer of the crashing pod, its Overview tab, and the toast of an action just done. */
export function PodDetails() {
  return (
    <>
      <Paper
        pos="fixed"
        top={52}
        right={0}
        bottom={0}
        w={DRAWER_WIDTH}
        radius={0}
        shadow="xl"
        style={{
          borderLeft: '1px solid var(--mantine-color-default-border)',
          zIndex: 200,
          overflow: 'hidden',
        }}
      >
        <Stack gap={0} h="100%">
          <Box px="lg" pt="md">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Box>
                <Group gap={8} c="var(--kl-status-error)" wrap="nowrap">
                  <IconCircleX size={18} stroke={1.75} aria-hidden />
                  <Title order={3} c="var(--mantine-color-text)">
                    {POD}
                  </Title>
                </Group>
                <Text size="sm" c="dimmed" mt={2}>
                  Pod · shop · CrashLoopBackOff
                </Text>
              </Box>
              <Group gap={4} wrap="nowrap">
                <Button variant="subtle" color="gray" size="xs" leftSection={<IconFileText size={14} />}>
                  Logs
                </Button>
                <Button variant="subtle" color="gray" size="xs" leftSection={<IconTerminal2 size={14} />}>
                  Shell
                </Button>
                <ActionIcon variant="default" aria-label="Actions">
                  <IconDots size={16} />
                </ActionIcon>
                <ActionIcon variant="subtle" color="gray" aria-label="Close details">
                  <IconX size={16} />
                </ActionIcon>
              </Group>
            </Group>
            <Tabs defaultValue="overview" mt="md">
              <Tabs.List>
                <Tabs.Tab value="overview">Overview</Tabs.Tab>
                <Tabs.Tab value="logs">Logs</Tabs.Tab>
                <Tabs.Tab
                  value="events"
                  rightSection={
                    <Badge size="xs" variant="light" color="gray" circle>
                      3
                    </Badge>
                  }
                >
                  Events
                </Tabs.Tab>
                <Tabs.Tab value="yaml">YAML</Tabs.Tab>
                <Tabs.Tab value="files">Files</Tabs.Tab>
                <Tabs.Tab value="permissions" disabled>
                  Permissions
                </Tabs.Tab>
              </Tabs.List>
            </Tabs>
          </Box>
          <Stack gap="lg" p="lg" style={{ overflow: 'hidden' }}>
            <Alert
              variant="light"
              color="red"
              icon={<IconAlertTriangle size={18} />}
              title="Back-off restarting failed container web"
            >
              <Text size="sm">The container exited with code 1 fourteen times in 41 minutes.</Text>
              <Button size="xs" variant="default" mt="sm" leftSection={<IconFileText size={14} />}>
                Open previous logs
              </Button>
            </Alert>
            <SimpleGrid cols={3} spacing="md" verticalSpacing="md">
              <Fact label="Node">node-a1</Fact>
              <Fact label="Pod IP">10.42.1.17</Fact>
              <Fact label="QoS class">Burstable</Fact>
              <Fact label="Controlled by ReplicaSet">
                <Anchor size="sm">web-6f8d2c4b7</Anchor>
              </Fact>
              <Fact label="Created">41 minutes ago</Fact>
              <Fact label="Service account">web</Fact>
            </SimpleGrid>
            <Box>
              <Text size="sm" fw={600} mb="xs">
                Containers
              </Text>
              <Paper withBorder p="sm">
                <Group justify="space-between" mb={6}>
                  <Text size="sm" fw={500}>
                    web
                  </Text>
                  <Text size="sm" c="var(--kl-status-error)">
                    Waiting: CrashLoopBackOff
                  </Text>
                </Group>
                <Code>ghcr.io/shop/web:1.8.2</Code>
                <Text size="xs" c="dimmed" mt={6}>
                  14 restarts · last exit code 1 · limits 500m CPU, 256Mi memory
                </Text>
              </Paper>
            </Box>
            <Box>
              <Text size="sm" fw={600} mb="xs">
                Labels
              </Text>
              <Group gap={6}>
                <Badge variant="default" radius="sm" tt="none" fw={500} style={{ letterSpacing: 0 }}>
                  app=web
                </Badge>
                <Badge variant="default" radius="sm" tt="none" fw={500} style={{ letterSpacing: 0 }}>
                  pod-template-hash=6f8d2c4b7
                </Badge>
                <Badge variant="default" radius="sm" tt="none" fw={500} style={{ letterSpacing: 0 }}>
                  tier=frontend
                </Badge>
              </Group>
            </Box>
          </Stack>
        </Stack>
      </Paper>
      <Notification
        pos="fixed"
        bottom={24}
        right={DRAWER_WIDTH + 24}
        w={340}
        withBorder
        icon={<IconCheck size={16} />}
        color="green"
        title="Restarted deployment web"
        onClose={() => undefined}
        style={{ zIndex: 300 }}
      >
        Its 2 pods are being replaced.
      </Notification>
    </>
  );
}
