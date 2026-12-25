import { Alert, Button } from '@mantine/core';
import { IconAlertTriangle, IconCircleX, IconInfoCircle } from '@tabler/icons-react';
import type { ReactNode } from 'react';

export type BannerKind = 'info' | 'warning' | 'error';

const LOOK = {
  info: { color: 'primary', Icon: IconInfoCircle },
  warning: { color: 'yellow', Icon: IconAlertTriangle },
  error: { color: 'red', Icon: IconCircleX },
} as const;

/** A message about the page or the object shown: info is announced politely, warning and error at once. */
export function Banner({
  kind,
  title,
  action,
  children,
}: {
  kind: BannerKind;
  title?: string;
  action?: { label: string; onClick: () => void };
  children: ReactNode;
}) {
  const { color, Icon } = LOOK[kind];
  return (
    <Alert
      variant="light"
      color={color}
      icon={<Icon size={18} />}
      title={title}
      role={kind === 'info' ? 'status' : 'alert'}
    >
      {children}
      {action && (
        <Button display="block" size="xs" variant="default" mt="sm" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </Alert>
  );
}
