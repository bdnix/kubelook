import { Skeleton, Stack, VisuallyHidden } from '@mantine/core';

const WIDTHS = ['72%', '56%', '64%', '48%', '68%', '60%', '52%', '70%'];

/** Placeholder lines while content loads, announced to screen readers as a status that says what is loading. */
export function Loading({ label = 'Loading…', lines = 3 }: { label?: string; lines?: number }) {
  return (
    <Stack role="status" gap={12} py="xs">
      <VisuallyHidden>{label}</VisuallyHidden>
      {WIDTHS.slice(0, lines).map((w, i) => (
        <Skeleton key={i} h={10} w={w} radius="xl" />
      ))}
    </Stack>
  );
}
