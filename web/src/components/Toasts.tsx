import { Notification, Stack } from '@mantine/core';
import { IconCheck, IconX } from '@tabler/icons-react';
import { useEffect } from 'react';
import { create } from 'zustand';

/** How long a success stays on screen. A failure stays until it is closed. */
export const TOAST_MS = 6000;

export interface ToastInput {
  title: string;
  message?: string;
  kind?: 'success' | 'error';
}

interface Toast extends Required<Pick<ToastInput, 'title' | 'kind'>> {
  id: number;
  message?: string;
}

let nextId = 1;
const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

const dismiss = (id: number) => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Shows the result of an action at the bottom of the page. */
export function toast({ title, message, kind = 'success' }: ToastInput): void {
  useToasts.setState((s) => ({ toasts: [...s.toasts, { id: nextId++, title, message, kind }] }));
}

export const clearToasts = () => useToasts.setState({ toasts: [] });

function Item({ t }: { t: Toast }) {
  const error = t.kind === 'error';
  useEffect(() => {
    if (error) return undefined;
    const timer = setTimeout(() => dismiss(t.id), TOAST_MS);
    return () => clearTimeout(timer);
  }, [error, t.id]);
  return (
    <Notification
      role={error ? 'alert' : 'status'}
      withBorder
      color={error ? 'red' : 'green'}
      icon={error ? <IconX size={16} /> : <IconCheck size={16} />}
      title={t.title}
      closeButtonProps={{ 'aria-label': 'Close' }}
      onClose={() => dismiss(t.id)}
    >
      {t.message}
    </Notification>
  );
}

/** Where toasts appear; mounted once, beside the app. */
export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <Stack
      pos="fixed"
      bottom={24}
      right={24}
      w={340}
      gap="sm"
      style={{ zIndex: 'var(--mantine-z-index-max)' }}
    >
      {toasts.map((t) => (
        <Item key={t.id} t={t} />
      ))}
    </Stack>
  );
}
