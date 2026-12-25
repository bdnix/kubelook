import { Code, Group, Stack } from '@mantine/core';
import { IconCopy } from '@tabler/icons-react';
import { Dialog } from '../../components/Dialog';
import { type ReactNode } from 'react';
import { Button, IconButton } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';

export interface Clipboard {
  writeText(text: string): Promise<void>;
}

/** The browser clipboard; tests pass their own. */
const browserClipboard: Clipboard = { writeText: (t) => navigator.clipboard.writeText(t) };

export interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  error?: string;
  /** Disables the confirm button while the input is not valid. */
  canConfirm?: boolean;
  /** The kubectl command that does the same; offered with a Copy button. */
  kubectl: string;
  onConfirm: () => void;
  onCancel: () => void;
  clipboard?: Clipboard;
  /** The label of the copy button; kubectl by default. */
  copyLabel?: string;
  children?: ReactNode;
}

/** A modal that says what will happen, offers the kubectl equivalent and asks to confirm. */
export function ConfirmDialog({
  title,
  confirmLabel,
  destructive = false,
  busy = false,
  error,
  canConfirm = true,
  kubectl,
  onConfirm,
  onCancel,
  clipboard = browserClipboard,
  copyLabel = 'Copy as kubectl',
  children,
}: ConfirmDialogProps) {
  return (
    <Dialog title={title} onClose={onCancel}>
      <Stack gap="md">
        {children && (
          <Stack gap="sm" fz="sm">
            {children}
          </Stack>
        )}
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Code block flex={1} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {kubectl}
          </Code>
          <IconButton
            label={copyLabel}
            kind="secondary"
            icon={<IconCopy size={14} />}
            onClick={() => void clipboard.writeText(kubectl)}
          />
        </Group>
        <ErrorText message={error} />
        <Group justify="flex-end" gap="sm">
          <Button data-autofocus onClick={onCancel}>
            Cancel
          </Button>
          <Button
            kind={destructive ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={!canConfirm}
            loading={busy}
          >
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </Dialog>
  );
}
