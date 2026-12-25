import { Group, Progress, Text } from '@mantine/core';

export interface UsageBarProps {
  label: string;
  used: number;
  /** What it is measured against (a node's allocatable); 0 when unknown. */
  total: number;
  format: (n: number) => string;
  /** Only the bar and the percentage, for a table cell; the label is then only the accessible name. */
  compact?: boolean;
}

/** Above this share the bar turns to the warning colour. */
const HIGH = 75;

/** A meter with the numbers beside it as text. */
export function UsageBar({ label, used, total, format, compact }: UsageBarProps) {
  const percent = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  // A meter, not Mantine's progressbar: usage is a measurement, not progress towards an end.
  const bar = (
    <Progress.Root
      w={compact ? 56 : 120}
      size="sm"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <Progress.Section
        value={percent}
        withAria={false}
        color={percent > HIGH ? 'var(--kl-status-warning)' : undefined}
      />
    </Progress.Root>
  );
  if (compact)
    return (
      <Group gap={8} wrap="nowrap">
        {bar}
        <Text size="xs" c="dimmed" w={30}>
          {percent}%
        </Text>
      </Group>
    );
  return (
    <Group gap="sm" wrap="nowrap">
      <Text size="sm" w={64}>
        {label}
      </Text>
      {bar}
      <Text size="sm" c="dimmed">
        {total > 0
          ? `${format(used)} of ${format(total)} (${percent}%)`
          : `${format(used)} (allocatable unknown)`}
      </Text>
    </Group>
  );
}
