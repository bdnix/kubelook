import { Group, Text } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconCircleX,
  IconHelpCircle,
  IconProgress,
  type Icon,
} from '@tabler/icons-react';
import type { Severity, Status } from '../kinds/types';

/** The icon of a status and what it says to assistive technology. */
export const SEVERITY: Record<Severity, { Icon: Icon; label: string }> = {
  ok: { Icon: IconCircleCheck, label: 'healthy' },
  warning: { Icon: IconAlertTriangle, label: 'needs attention' },
  error: { Icon: IconCircleX, label: 'failing' },
  pending: { Icon: IconProgress, label: 'in progress' },
  unknown: { Icon: IconHelpCircle, label: 'unknown' },
};

/** A status as text in its status colour, with an icon of its own shape and label: colour is never the only signal. */
export function StatusBadge({ status }: { status: Status }) {
  const { Icon, label } = SEVERITY[status.severity];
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
