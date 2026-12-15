import {
  Anchor,
  Box,
  Button,
  Group,
  NavLink,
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
  IconBox,
  IconCircleCheck,
  IconCircleX,
  IconClockHour4,
  IconHelpCircle,
  IconStack2,
} from '@tabler/icons-react';
import type { StatusKind } from '../theme/directions';
import { contrast, themeOther } from '../theme/theme';

const SIZES: MantineSize[] = ['xs', 'sm', 'md', 'lg', 'xl'];
const STATUS_ICONS: Record<StatusKind, typeof IconCircleCheck> = {
  ok: IconCircleCheck,
  warning: IconAlertTriangle,
  error: IconCircleX,
  unknown: IconHelpCircle,
  pending: IconClockHour4,
};

/** Mantine writes sizes as `calc(<n>rem * var(--mantine-scale))`; the scale is 1, so this is n × 16 px. */
const px = (size: string) => {
  const rem = /([\d.]+)rem/.exec(size)?.[1];
  return rem ? `${Number(rem) * 16}px` : size;
};

function Palette({ name }: { name: string }) {
  const theme = useMantineTheme();
  return (
    <Stack gap={4}>
      <Text size="sm" fw={600}>
        {name}
      </Text>
      <Group gap={0}>
        {theme.colors[name]?.map((colour, shade) => (
          <Box key={shade} w={56} h={36} bg={colour} title={`${name}.${shade} ${colour}`}>
            <Text size="xs" c={shade < 5 ? '#000' : '#fff'} p={4}>
              {shade}
            </Text>
          </Box>
        ))}
      </Group>
    </Stack>
  );
}

/** The design tokens of one candidate look (D3), for the owner to compare in both colour schemes. */
export function TokenSheet() {
  const theme = useMantineTheme();
  const { direction, rowHeight } = themeOther(theme);
  const scheme = useComputedColorScheme('light');
  const page = direction.surfaces[scheme][0] ?? '#ffffff';
  return (
    <Stack gap="lg">
      <Title order={3}>{direction.label}</Title>
      <SimpleGrid cols={2} spacing="xl">
        <Stack gap="md">
          {Object.keys(direction.colors).map((name) => (
            <Palette key={name} name={name} />
          ))}
          <Group gap="sm">
            <Button>Primary</Button>
            <Button variant="default">Secondary</Button>
            <Button variant="light">Light</Button>
            <Anchor href="#tokens">A link</Anchor>
          </Group>
          <Paper withBorder w={260} p={4}>
            <NavLink label="Pods" leftSection={<IconBox size={16} />} active />
            <NavLink label="Deployments" leftSection={<IconStack2 size={16} />} />
          </Paper>
          <Stack gap={4}>
            {(Object.keys(direction.status[scheme]) as StatusKind[]).map((kind) => {
              const Icon = STATUS_ICONS[kind];
              const colour = direction.status[scheme][kind];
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
        </Stack>
        <Stack gap="md">
          <Stack gap={2}>
            <Title order={1}>Heading 1, Inter</Title>
            <Title order={2}>Heading 2</Title>
            <Title order={3}>Heading 3</Title>
            {SIZES.map((size) => (
              <Text key={size} size={size}>
                {size} {px(theme.fontSizes[size])}: Pods in shop, 12 running, 1 failing
              </Text>
            ))}
            <Text ff="monospace" size="sm">
              kubectl get pods -n shop
            </Text>
          </Stack>
          <Group gap="md">
            {SIZES.map((size) => (
              <Paper key={size} withBorder w={64} h={40} radius={size} p={4}>
                <Text size="xs">
                  {size} {theme.radius[size]}
                </Text>
              </Paper>
            ))}
          </Group>
          <Paper withBorder>
            {['orders-7d4f9 · Running', 'worker-5c2b1 · Running', 'web-6f8d2 · CrashLoopBackOff'].map(
              (row) => (
                <Text
                  key={row}
                  size="sm"
                  px="sm"
                  h={rowHeight}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    borderBottom: '1px solid var(--mantine-color-default-border)',
                  }}
                >
                  {row}
                </Text>
              ),
            )}
          </Paper>
          <Text size="xs" c="dimmed">
            Rows are {rowHeight}px: a list shows about 24 rows at 1440×900.
          </Text>
        </Stack>
      </SimpleGrid>
    </Stack>
  );
}
