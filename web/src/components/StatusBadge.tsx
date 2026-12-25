import { Group, Text } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconCircleX,
  IconHelpCircle,
  IconProgress,
} from '@tabler/icons-react';
import type { Severity, Status } from '../kinds/types';

const ICONS: Record<Severity, { Icon: typeof IconCircleCheck; label: string }> = {
  ok: { Icon: IconCircleCheck, label: 'healthy' },
  warning: { Icon: IconAlertTriangle, label: 'needs attention' },
  error: { Icon: IconCircleX, label: 'failing' },
  pending: { Icon: IconProgress, label: 'in progress' },
  unknown: { Icon: IconHelpCircle, label: 'unknown' },
};

/** A status as text in its status colour, with an icon of its own shape and label: colour is never the only signal. */
export function StatusBadge({ status }: { status: Status }) {
  const { Icon, label } = ICONS[status.severity];
  return (
    <Group
      component="span"
      gap={6}
      wrap="nowrap"
      display="inline-flex"
      c={`var(--kl-status-${status.severity})`}
    >
      <Icon size={16} stroke={1.75} role="img" aria-label={label} />
      <Text component="span" size="sm" c="inherit">
        {status.text}
      </Text>
    </Group>
  );
}
