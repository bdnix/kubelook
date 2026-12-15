import {
  Anchor,
  Box,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
  useComputedColorScheme,
  useMantineTheme,
  type MantineSize,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconCircleX,
  IconClockHour4,
  IconHelpCircle,
} from '@tabler/icons-react';
import { contrast, MARKER, ROW_HEIGHT, STATUS_COLOURS, SURFACES, type StatusKind } from '../theme/theme';

const SIZES: MantineSize[] = ['xs', 'sm', 'md', 'lg', 'xl'];

/** Mantine writes sizes as `calc(<n>rem * var(--mantine-scale))`; the scale is 1, so this is n × 16 px. */
const px = (size: string) => {
  const rem = /([\d.]+)rem/.exec(size)?.[1];
  return rem ? `${Number(rem) * 16}px` : size;
};
const STATUS_ICONS: Record<StatusKind, typeof IconCircleCheck> = {
  ok: IconCircleCheck,
  warning: IconAlertTriangle,
  error: IconCircleX,
  unknown: IconHelpCircle,
  pending: IconClockHour4,
};

function Palette({ name }: { name: 'gray' | 'dark' | 'blue' }) {
  const theme = useMantineTheme();
  return (
    <Stack gap={4}>
      <Text size="sm" fw={600}>
        {name}
      </Text>
      <Group gap={0}>
        {theme.colors[name].map((colour, shade) => (
          <Box key={colour} w={56} h={40} bg={colour} title={`${name}.${shade} ${colour}`}>
            <Text size="xs" c={shade < 5 ? 'gray.9' : 'gray.0'} p={4}>
              {shade}
            </Text>
          </Box>
        ))}
      </Group>
    </Stack>
  );
}

/** The design tokens of the theme (src/theme/theme.ts), for the owner to approve in both colour schemes. */
export function TokenSheet() {
  const theme = useMantineTheme();
  const scheme = useComputedColorScheme('light');
  const page = SURFACES[scheme][0] ?? '#ffffff';
  return (
    <SimpleGrid cols={2} spacing="xl">
      <Stack gap="lg">
        <Title order={3}>Colour</Title>
        <Palette name="gray" />
        <Palette name="dark" />
        <Palette name="blue" />
        <Group gap="sm">
          <Box w={24} h={24} bg={MARKER} style={{ borderRadius: theme.radius.sm }} />
          <Text size="sm">Selected item marker {MARKER}</Text>
        </Group>
        <Group gap="sm">
          <Button>Primary</Button>
          <Button variant="default">Secondary</Button>
          <Anchor href="#tokens">A link</Anchor>
        </Group>
        <Title order={3}>Status</Title>
        <Stack gap={6}>
          {(Object.keys(STATUS_COLOURS[scheme]) as StatusKind[]).map((kind) => {
            const Icon = STATUS_ICONS[kind];
            const colour = STATUS_COLOURS[scheme][kind];
            return (
              <Group key={kind} gap="xs" c={`var(--kl-status-${kind})`}>
                <Icon size={18} stroke={1.75} aria-hidden />
                <Text size="sm" fw={500} w={80}>
                  {kind}
                </Text>
                <Text size="xs" c="dimmed">
                  {colour}, {contrast(colour, page).toFixed(1)}:1 on the page
                </Text>
              </Group>
            );
          })}
        </Stack>
        <Title order={3}>Density</Title>
        <Paper withBorder>
          {['orders-7d4f9 · Running', 'worker-5c2b1 · Running', 'web-6f8d2 · CrashLoopBackOff'].map((row) => (
            <Text
              key={row}
              size="sm"
              px="sm"
              h={ROW_HEIGHT}
              style={{
                display: 'flex',
                alignItems: 'center',
                borderBottom: '1px solid var(--mantine-color-default-border)',
              }}
            >
              {row}
            </Text>
          ))}
        </Paper>
        <Text size="xs" c="dimmed">
          Rows are {ROW_HEIGHT}px: a list shows about 24 rows at 1440×900.
        </Text>
      </Stack>
      <Stack gap="lg">
        <Title order={3}>Type</Title>
        <Stack gap={4}>
          <Title order={1}>Heading 1, Inter</Title>
          <Title order={2}>Heading 2</Title>
          <Title order={3}>Heading 3</Title>
          <Title order={4}>Heading 4</Title>
          {SIZES.map((size) => (
            <Text key={size} size={size}>
              {size} {px(theme.fontSizes[size])}: Pods in shop, 12 running, 1 failing
            </Text>
          ))}
          <Text ff="monospace" size="sm">
            monospace: kubectl get pods -n shop
          </Text>
        </Stack>
        <Title order={3}>Spacing and radius</Title>
        <Group gap="md" align="end">
          {SIZES.map((size) => (
            <Stack key={size} gap={4} align="center">
              <Box w={theme.spacing[size]} h={theme.spacing[size]} bg="blue.6" />
              <Text size="xs">
                {size} {px(theme.spacing[size])}
              </Text>
            </Stack>
          ))}
        </Group>
        <Group gap="md">
          {SIZES.map((size) => (
            <Paper key={size} withBorder w={64} h={40} radius={size} p={4}>
              <Text size="xs">
                {size} {theme.radius[size]}
              </Text>
            </Paper>
          ))}
        </Group>
      </Stack>
    </SimpleGrid>
  );
}
