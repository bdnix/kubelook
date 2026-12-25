import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Box,
  Breadcrumbs,
  Button,
  Checkbox,
  Group,
  Kbd,
  NavLink,
  Progress,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconBox,
  IconChevronDown,
  IconCircleCheck,
  IconCircleX,
  IconClockHour4,
  IconDatabase,
  IconDots,
  IconFileText,
  IconFilter,
  IconPackage,
  IconKey,
  IconLayoutDashboard,
  IconNetwork,
  IconPlus,
  IconSearch,
  IconServer,
  IconStack2,
  IconTimeline,
} from '@tabler/icons-react';
import type { StatusKind } from '../theme/theme';
import { DeleteConfirm, EmptyPods, LoadingRows, PodDetails, RowMenu } from './PodsOverlays';

// A static mock of one real screen (walkthrough step 4: the pods of namespace shop in cluster prod), so the owner
// judges the look in use, not as swatches. Nothing here is wired to data.

const clusters = [
  { name: 'prod', initials: 'PR', status: 'ok' as StatusKind, active: true },
  { name: 'staging', initials: 'ST', status: 'ok' as StatusKind },
  { name: 'dev', initials: 'DV', status: 'warning' as StatusKind },
  { name: 'edge-eu', initials: 'EU', status: 'unknown' as StatusKind },
];

const nav = [
  { label: 'Overview', icon: IconLayoutDashboard },
  { section: 'Workloads' },
  { label: 'Pods', icon: IconBox, active: true },
  { label: 'Deployments', icon: IconStack2 },
  { label: 'StatefulSets', icon: IconDatabase },
  { label: 'Jobs', icon: IconTimeline },
  { section: 'Network' },
  { label: 'Services', icon: IconNetwork },
  { section: 'Config' },
  { label: 'ConfigMaps', icon: IconFileText },
  { label: 'Secrets', icon: IconKey },
  { section: 'Cluster' },
  { label: 'Nodes', icon: IconServer },
  { label: 'Helm releases', icon: IconPackage },
] as const;

const STATUS_ICON = {
  ok: IconCircleCheck,
  warning: IconAlertTriangle,
  error: IconCircleX,
  pending: IconClockHour4,
  unknown: IconCircleX,
};

const pods: {
  name: string;
  status: string;
  kind: StatusKind;
  ready: string;
  restarts: number;
  cpu: number;
  memory: number;
  node: string;
  age: string;
}[] = [
  {
    name: 'orders-7d4f9b6c5-x2kqp',
    status: 'Running',
    kind: 'ok',
    ready: '2/2',
    restarts: 0,
    cpu: 34,
    memory: 52,
    node: 'node-a1',
    age: '3d',
  },
  {
    name: 'orders-7d4f9b6c5-m8wzr',
    status: 'Running',
    kind: 'ok',
    ready: '2/2',
    restarts: 0,
    cpu: 29,
    memory: 49,
    node: 'node-a2',
    age: '3d',
  },
  {
    name: 'web-6f8d2c4b7-q9tll',
    status: 'CrashLoopBackOff',
    kind: 'error',
    ready: '0/1',
    restarts: 14,
    cpu: 2,
    memory: 8,
    node: 'node-a1',
    age: '41m',
  },
  {
    name: 'web-6f8d2c4b7-h4fpn',
    status: 'Running',
    kind: 'ok',
    ready: '1/1',
    restarts: 0,
    cpu: 12,
    memory: 31,
    node: 'node-b1',
    age: '2d',
  },
  {
    name: 'worker-5c2b1d8e9-7nvjq',
    status: 'Running',
    kind: 'ok',
    ready: '1/1',
    restarts: 2,
    cpu: 71,
    memory: 64,
    node: 'node-b2',
    age: '5d',
  },
  {
    name: 'payment-gateway-84c6f-tz5rd',
    status: 'Running',
    kind: 'ok',
    ready: '1/1',
    restarts: 0,
    cpu: 8,
    memory: 22,
    node: 'node-a2',
    age: '12d',
  },
  {
    name: 'cart-75bd9c8f4-lp2xc',
    status: 'Pending',
    kind: 'pending',
    ready: '0/1',
    restarts: 0,
    cpu: 0,
    memory: 0,
    node: '—',
    age: '2m',
  },
  {
    name: 'search-indexer-0',
    status: 'Running',
    kind: 'ok',
    ready: '1/1',
    restarts: 0,
    cpu: 46,
    memory: 81,
    node: 'node-b1',
    age: '9d',
  },
  {
    name: 'search-indexer-1',
    status: 'Running',
    kind: 'ok',
    ready: '1/1',
    restarts: 0,
    cpu: 44,
    memory: 79,
    node: 'node-b2',
    age: '9d',
  },
  {
    name: 'mailer-6b9f7d5c8-ds4wk',
    status: 'ImagePullBackOff',
    kind: 'warning',
    ready: '0/1',
    restarts: 0,
    cpu: 0,
    memory: 0,
    node: 'node-a1',
    age: '7m',
  },
  {
    name: 'redis-0',
    status: 'Running',
    kind: 'ok',
    ready: '1/1',
    restarts: 1,
    cpu: 5,
    memory: 18,
    node: 'node-a2',
    age: '21d',
  },
  {
    name: 'migrate-shop-29184-8kz4f',
    status: 'Completed',
    kind: 'unknown',
    ready: '0/1',
    restarts: 0,
    cpu: 0,
    memory: 0,
    node: 'node-b1',
    age: '3d',
  },
];

function StatusDot({ kind }: { kind: StatusKind }) {
  return <Box w={8} h={8} style={{ borderRadius: 8, background: `var(--kl-status-${kind})` }} />;
}

function Usage({ value }: { value: number }) {
  if (value === 0)
    return (
      <Text size="sm" c="dimmed">
        —
      </Text>
    );
  return (
    <Group gap={8} wrap="nowrap">
      <Progress value={value} w={56} size="sm" color={value > 75 ? 'var(--kl-status-warning)' : undefined} />
      <Text size="xs" c="dimmed" w={30}>
        {value}%
      </Text>
    </Group>
  );
}

/** One state of the screen: the approved list, or the list with one overlay or state the owner approves next. */
export type PodsVariant = 'list' | 'details' | 'menu' | 'confirm' | 'empty' | 'loading';

export function PodsScreen({ variant = 'list' }: { variant?: PodsVariant }) {
  const namespace = variant === 'empty' ? 'payments' : 'shop';
  const count = variant === 'empty' ? '0' : variant === 'loading' ? '' : '12';
  return (
    <AppShell header={{ height: 52 }} navbar={{ width: 304, breakpoint: 0 }} padding={0}>
      <AppShell.Header px="md">
        <Group h="100%" justify="space-between" wrap="nowrap">
          <Group gap="md" wrap="nowrap">
            <Text fw={700} size="lg">
              Kubelook
            </Text>
            <Breadcrumbs separator="/" fz="sm">
              <Text size="sm">prod</Text>
              <Text size="sm">{namespace}</Text>
              <Text size="sm" fw={600}>
                Pods
              </Text>
            </Breadcrumbs>
          </Group>
          <Group gap="sm" wrap="nowrap">
            <UnstyledButton
              px="sm"
              h={32}
              w={300}
              style={{
                border: '1px solid var(--mantine-color-default-border)',
                borderRadius: 'var(--mantine-radius-sm)',
              }}
            >
              <Group justify="space-between">
                <Group gap={8}>
                  <IconSearch size={16} />
                  <Text size="sm" c="dimmed">
                    Search resources…
                  </Text>
                </Group>
                <Kbd size="xs">⌘ K</Kbd>
              </Group>
            </UnstyledButton>
            <Badge variant="light" radius="sm">
              prod · admin
            </Badge>
            <Avatar size={30} radius="xl" color="primary">
              A
            </Avatar>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar>
        <Group h="100%" gap={0} align="stretch" wrap="nowrap">
          <Stack
            w={60}
            py="sm"
            gap="sm"
            align="center"
            style={{ borderRight: '1px solid var(--mantine-color-default-border)' }}
          >
            {clusters.map((c) => (
              <Tooltip key={c.name} label={c.name} position="right">
                <Box pos="relative">
                  <Avatar
                    radius="sm"
                    size={38}
                    variant={c.active ? 'filled' : 'light'}
                    color={c.active ? 'primary' : 'gray'}
                  >
                    {c.initials}
                  </Avatar>
                  <Box pos="absolute" bottom={-2} right={-2}>
                    <StatusDot kind={c.status} />
                  </Box>
                </Box>
              </Tooltip>
            ))}
            <ActionIcon variant="subtle" color="gray" size={38} aria-label="Add credentials">
              <IconPlus size={18} />
            </ActionIcon>
          </Stack>
          <ScrollArea flex={1} px="xs" py="sm">
            {nav.map((item) =>
              'section' in item ? (
                <Text key={item.section} size="xs" fw={600} c="dimmed" tt="uppercase" px="sm" pt="md" pb={4}>
                  {item.section}
                </Text>
              ) : (
                <NavLink
                  key={item.label}
                  label={item.label}
                  leftSection={<item.icon size={16} stroke={1.75} />}
                  active={'active' in item && item.active}
                  py={6}
                  style={{ borderRadius: 'var(--mantine-radius-sm)' }}
                />
              ),
            )}
          </ScrollArea>
        </Group>
      </AppShell.Navbar>
      <AppShell.Main>
        <Stack gap="md" p="lg">
          <Group justify="space-between">
            <Group gap="sm" align="baseline">
              <Title order={2}>Pods</Title>
              <Text c="dimmed">{count}</Text>
            </Group>
            <Group gap="sm">
              <Select
                size="sm"
                w={180}
                data={[namespace]}
                value={namespace}
                leftSection={
                  <Text size="xs" c="dimmed">
                    ns
                  </Text>
                }
                rightSection={<IconChevronDown size={14} />}
                readOnly
              />
              <TextInput
                size="sm"
                w={240}
                placeholder="Filter by name"
                leftSection={<IconSearch size={14} />}
              />
              <Button variant="default" leftSection={<IconFilter size={14} />}>
                Filter
              </Button>
              <Button leftSection={<IconPlus size={14} />}>Create</Button>
            </Group>
          </Group>
          {variant === 'empty' ? (
            <EmptyPods />
          ) : (
            <Table
              highlightOnHover
              verticalSpacing={6}
              horizontalSpacing="sm"
              style={{
                border: '1px solid var(--mantine-color-default-border)',
                borderRadius: 'var(--mantine-radius-sm)',
              }}
            >
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={36}>
                    <Checkbox size="xs" aria-label="Select all" />
                  </Table.Th>
                  <Table.Th>Name</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th ta="right">Ready</Table.Th>
                  <Table.Th ta="right">Restarts</Table.Th>
                  <Table.Th>CPU</Table.Th>
                  <Table.Th>Memory</Table.Th>
                  <Table.Th>Node</Table.Th>
                  <Table.Th ta="right">Age</Table.Th>
                  <Table.Th w={40} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {variant === 'loading' ? (
                  <LoadingRows />
                ) : (
                  pods.map((p) => {
                    const Icon = STATUS_ICON[p.kind];
                    return (
                      <Table.Tr key={p.name}>
                        <Table.Td>
                          <Checkbox size="xs" aria-label={`Select ${p.name}`} />
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm" fw={500}>
                            {p.name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={6} wrap="nowrap" c={`var(--kl-status-${p.kind})`}>
                            <Icon size={16} stroke={1.75} aria-hidden />
                            <Text size="sm">{p.status}</Text>
                          </Group>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="sm">{p.ready}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="sm" c={p.restarts > 5 ? 'var(--kl-status-warning)' : undefined}>
                            {p.restarts}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Usage value={p.cpu} />
                        </Table.Td>
                        <Table.Td>
                          <Usage value={p.memory} />
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm" c="dimmed">
                            {p.node}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="sm" c="dimmed">
                            {p.age}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {variant === 'menu' && p.kind === 'error' ? (
                            <RowMenu name={p.name} />
                          ) : (
                            <ActionIcon
                              variant="subtle"
                              color="gray"
                              size="sm"
                              aria-label={`Actions for ${p.name}`}
                            >
                              <IconDots size={16} />
                            </ActionIcon>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    );
                  })
                )}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
        {variant === 'details' && <PodDetails />}
        {variant === 'confirm' && <DeleteConfirm />}
      </AppShell.Main>
    </AppShell>
  );
}
