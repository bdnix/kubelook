import { Checkbox as MantineCheckbox, NativeSelect } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import type { ReactNode } from 'react';

export type Option = string | { value: string; label: string };

/**
 * A native select: the browser's own keyboard, form and screen reader behaviour, in the theme's look. With
 * hideLabel the label is only the accessible name, for toolbars where the context names it.
 */
export function Select({
  label,
  hideLabel,
  value,
  options,
  onChange,
  icon,
  disabled,
  title,
  size = 'sm',
  w,
}: {
  label: string;
  hideLabel?: boolean;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
  icon?: ReactNode;
  disabled?: boolean;
  /** Why it is disabled, shown on hover. */
  title?: string | undefined;
  size?: 'xs' | 'sm';
  w?: number | string;
}) {
  return (
    <NativeSelect
      size={size}
      title={title}
      w={w}
      label={hideLabel ? undefined : label}
      aria-label={hideLabel ? label : undefined}
      value={value}
      data={options.map((o) => (typeof o === 'string' ? o : { value: o.value, label: o.label }))}
      onChange={(e) => onChange(e.currentTarget.value)}
      leftSection={icon}
      rightSection={<IconChevronDown size={14} />}
      disabled={disabled}
    />
  );
}

/** A checkbox that reports its new state. With hideLabel the label is only the accessible name, as in a table row. */
export function Checkbox({
  label,
  hideLabel,
  checked,
  indeterminate,
  onChange,
  disabled,
}: {
  label: string;
  hideLabel?: boolean;
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <MantineCheckbox
      size={hideLabel ? 'xs' : 'sm'}
      label={hideLabel ? undefined : label}
      aria-label={hideLabel ? label : undefined}
      checked={checked}
      indeterminate={indeterminate}
      onChange={(e) => onChange(e.currentTarget.checked)}
      disabled={disabled}
    />
  );
}
