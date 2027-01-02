import { Menu as MantineMenu } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { usePopup } from '../lib/usePopup';
import { Button, IconButton } from './Button';
import { verbIcon } from './verbIcon';

export interface MenuItem {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  /** Why the item is disabled, shown on hover. */
  title?: string;
  /** Deletes or disrupts: shown in the error colour, after a divider. */
  danger?: boolean;
}

/**
 * A button that opens a list of actions. The arrow keys move through it, Escape closes it and gives the focus back
 * to the button. Danger items come last, after a divider.
 */
export function Menu({
  label,
  items,
  disabled,
  icon,
  defaultOpened,
  onOpen,
}: {
  label: string;
  items: MenuItem[];
  disabled?: boolean;
  /** Shown in place of the label, which is then the accessible name: for the menu of a row. */
  icon?: ReactNode;
  defaultOpened?: boolean;
  /** Called each time it is opened. */
  onOpen?: () => void;
}) {
  const popup = usePopup(defaultOpened, onOpen);
  const safe = items.filter((i) => !i.danger);
  const danger = items.filter((i) => i.danger);
  const item = (i: MenuItem) => (
    <MantineMenu.Item
      key={i.label}
      leftSection={i.icon ?? verbIcon(i.label)}
      disabled={i.disabled}
      title={i.title}
      color={i.danger ? 'var(--kl-status-error)' : undefined}
      onClick={i.onClick}
    >
      {i.label}
    </MantineMenu.Item>
  );
  return (
    <MantineMenu position="bottom-end" width={220} shadow="md" disabled={disabled} {...popup}>
      <MantineMenu.Target>
        {icon ? (
          <IconButton label={label} icon={icon} disabled={disabled} aria-haspopup="menu" />
        ) : (
          <Button disabled={disabled} aria-haspopup="menu" after={<IconChevronDown size={14} aria-hidden />}>
            {label}
          </Button>
        )}
      </MantineMenu.Target>
      <MantineMenu.Dropdown aria-label={label}>
        {safe.map(item)}
        {safe.length > 0 && danger.length > 0 && <MantineMenu.Divider />}
        {danger.map(item)}
      </MantineMenu.Dropdown>
    </MantineMenu>
  );
}
