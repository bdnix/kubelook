import { Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconInbox } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

export interface EmptyAction {
  label: string;
  onClick?: () => void;
  /** A page of the app to go to, in place of onClick. */
  to?: string;
  primary?: boolean;
}

/** In place of a list or panel with nothing in it: what is missing, why, and what to do next. */
export function EmptyState({
  title,
  icon = <IconInbox size={24} stroke={1.5} />,
  actions = [],
  children,
}: {
  title: string;
  icon?: ReactNode;
  actions?: EmptyAction[];
  children?: ReactNode;
}) {
  return (
    <Paper withBorder py={72}>
      <Stack align="center" gap="xs">
        <ThemeIcon variant="light" color="gray" size={48} radius="xl" aria-hidden>
          {icon}
        </ThemeIcon>
        <Title order={4} mt="xs">
          {title}
        </Title>
        {children && (
          <Text size="sm" c="dimmed" maw={380} ta="center">
            {children}
          </Text>
        )}
        {actions.length > 0 && (
          <Group gap="sm" mt="md">
            {actions.map((a) =>
              a.to !== undefined ? (
                <Button key={a.label} variant={a.primary ? 'filled' : 'default'} component={Link} to={a.to}>
                  {a.label}
                </Button>
              ) : (
                <Button key={a.label} variant={a.primary ? 'filled' : 'default'} onClick={a.onClick}>
                  {a.label}
                </Button>
              ),
            )}
          </Group>
        )}
      </Stack>
    </Paper>
  );
}
