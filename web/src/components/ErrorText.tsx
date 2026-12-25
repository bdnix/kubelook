import { Text } from '@mantine/core';

/** An error message as plain text, announced to assistive technology. Renders nothing without a message. */
export function ErrorText({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <Text size="sm" c="var(--kl-status-error)" role="alert">
      {message}
    </Text>
  );
}
