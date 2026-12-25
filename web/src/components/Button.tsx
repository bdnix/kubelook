import { ActionIcon, Button as MantineButton } from '@mantine/core';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** What a button does, which sets how much it stands out. */
export type ButtonKind = 'primary' | 'secondary' | 'danger' | 'subtle';

const LOOK: Record<ButtonKind, { variant: string; color?: string }> = {
  primary: { variant: 'filled' },
  secondary: { variant: 'default' },
  danger: { variant: 'filled', color: 'red' },
  subtle: { variant: 'subtle', color: 'gray' },
};

// An icon alone carries less weight than a label, so a danger icon is red on a subtle background, not a red block.
const ICON_LOOK: Record<Exclude<ButtonKind, 'primary'>, { variant: string; color?: string }> = {
  secondary: { variant: 'default' },
  danger: { variant: 'subtle', color: 'red' },
  subtle: { variant: 'subtle', color: 'gray' },
};

type NativeProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'>;

/**
 * A button. It never submits a form unless `type="submit"`. One primary action per view; danger for actions that
 * delete or disrupt; subtle for low-emphasis actions in rows and toolbars.
 */
export function Button({
  kind = 'secondary',
  loading,
  icon,
  ...rest
}: NativeProps & { kind?: ButtonKind; loading?: boolean; icon?: ReactNode }) {
  return <MantineButton {...LOOK[kind]} loading={loading} leftSection={icon} {...rest} />;
}

/** A button that is only an icon. Its label is its accessible name and its tooltip text for screen readers. */
export function IconButton({
  label,
  icon,
  kind = 'subtle',
  ...rest
}: Omit<NativeProps, 'children' | 'aria-label'> & {
  label: string;
  icon: ReactNode;
  kind?: Exclude<ButtonKind, 'primary'>;
}) {
  return (
    <ActionIcon {...ICON_LOOK[kind]} size="md" aria-label={label} title={label} {...rest}>
      {icon}
    </ActionIcon>
  );
}
