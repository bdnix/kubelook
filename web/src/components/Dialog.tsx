import { Group, Modal, Stack } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';

/**
 * A modal dialog, shown while it is mounted. Tab stays inside, focus starts on the element marked data-autofocus
 * (Cancel, in a confirmation) and goes back to the opener on close. Escape closes it and goes no further, so the
 * drawer or dock behind it stays open.
 */
export function Dialog({
  title,
  onClose,
  size = 460,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  size?: number | string;
  children: ReactNode;
}) {
  // Callers unmount the dialog rather than close it, and Mantine gives focus back only on close.
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useEffect(
    () => () => {
      if (opener?.isConnected) opener.focus();
    },
    [opener],
  );
  return (
    <Modal
      opened
      onClose={onClose}
      title={title}
      size={size}
      centered
      closeOnEscape={false}
      returnFocus={false}
      overlayProps={{ backgroundOpacity: 0.45 }}
      styles={{ title: { fontWeight: 600 } }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      {children}
    </Modal>
  );
}

/** The content of a dialog, evenly spaced. */
export function DialogBody({ children }: { children: ReactNode }) {
  return <Stack gap="md">{children}</Stack>;
}

/** The buttons of a dialog, at its end: Cancel first, the action last. */
export function DialogActions({ children }: { children: ReactNode }) {
  return (
    <Group justify="flex-end" gap="sm">
      {children}
    </Group>
  );
}
