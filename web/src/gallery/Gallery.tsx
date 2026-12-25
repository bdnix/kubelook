import { Container, Group, Title } from '@mantine/core';
import { IconEdit, IconFileText, IconPlugConnected, IconTerminal2, IconTrash } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Banner } from '../components/Banner';
import { Menu } from '../components/Menu';
import { StatusBadge } from '../components/StatusBadge';
import { ConfirmDialog } from '../features/actions/ConfirmDialog';
import type { Severity } from '../kinds/types';
import { ButtonSheet } from './ButtonSheet';
import { FormSheet } from './FormSheet';
import { PodsScreen } from './PodsScreen';
import { StatesSheet } from './StatesSheet';
import { TableSheet } from './TableSheet';
import { TabsSheet } from './TabsSheet';
import { ToastSheet } from './ToastSheet';
import { TokenSheet } from './TokenSheet';

const severities: Severity[] = ['ok', 'warning', 'error', 'unknown'];
const ignore = () => undefined;

/**
 * The sections of the gallery, in the order the owner approves them (PLAN.md §3.4). `gallery.html?section=<id>`
 * shows one section, which is what a screenshot test takes.
 */
const sections: { id: string; title: string; content: ReactNode; screen?: boolean }[] = [
  { id: 'tokens', title: 'Tokens', content: <TokenSheet /> },
  // A whole screen, shown full size without the gallery's heading.
  { id: 'screen-pods', title: 'Pods screen', content: <PodsScreen />, screen: true },
  {
    id: 'screen-pods-details',
    title: 'Pod details',
    content: <PodsScreen variant="details" />,
    screen: true,
  },
  { id: 'screen-pods-menu', title: 'Row menu', content: <PodsScreen variant="menu" />, screen: true },
  {
    id: 'screen-pods-confirm',
    title: 'Delete confirmation',
    content: <PodsScreen variant="confirm" />,
    screen: true,
  },
  {
    id: 'screen-pods-empty',
    title: 'Empty namespace',
    content: <PodsScreen variant="empty" />,
    screen: true,
  },
  { id: 'screen-pods-loading', title: 'Loading', content: <PodsScreen variant="loading" />, screen: true },
  { id: 'button', title: 'Button', content: <ButtonSheet /> },
  { id: 'form', title: 'Form fields', content: <FormSheet /> },
  { id: 'states', title: 'Empty, loading and usage', content: <StatesSheet /> },
  {
    id: 'menu',
    title: 'Menu',
    content: (
      <Group justify="flex-end" maw={480} pb={320}>
        <Menu
          label="Actions"
          items={[
            { label: 'View logs', icon: <IconFileText size={14} />, onClick: ignore },
            { label: 'Open shell', icon: <IconTerminal2 size={14} />, onClick: ignore },
            {
              label: 'Port forward',
              icon: <IconPlugConnected size={14} />,
              onClick: ignore,
              disabled: true,
              title: 'You may not create pods/portforward in shop',
            },
            { label: 'Edit YAML', icon: <IconEdit size={14} />, onClick: ignore },
            { label: 'Delete', icon: <IconTrash size={14} />, onClick: ignore, danger: true },
          ]}
        />
      </Group>
    ),
  },
  { id: 'table', title: 'Table', content: <TableSheet /> },
  { id: 'tabs', title: 'Tabs', content: <TabsSheet /> },
  { id: 'toast', title: 'Toast', content: <ToastSheet /> },
  {
    id: 'confirm',
    title: 'Confirm dialog',
    content: (
      <ConfirmDialog
        title="Delete pod web-6f8d2c4b7-q9tll?"
        confirmLabel="Delete pod"
        destructive
        kubectl="kubectl delete pod web-6f8d2c4b7-q9tll -n shop"
        onConfirm={ignore}
        onCancel={ignore}
      >
        Its ReplicaSet web-6f8d2c4b7 starts a replacement, so the pod&apos;s logs and files are lost.
      </ConfirmDialog>
    ),
  },
  {
    id: 'banner',
    title: 'Banner',
    content: (
      <>
        <Banner kind="info">Vault token expires in 25 minutes.</Banner>
        <Banner kind="warning" action={{ label: 'Replace token', onClick: ignore }}>
          The Vault token for prod expires soon.
        </Banner>
        <Banner kind="error">The cluster prod is unreachable.</Banner>
      </>
    ),
  },
  {
    id: 'status-badge',
    title: 'Status badge',
    content: severities.map((severity) => (
      <p key={severity}>
        <StatusBadge status={{ text: severity, severity }} />
      </p>
    )),
  },
];

/** The design gallery the UI tests screenshot. It is not part of the production build (vite.config.ts). */
export function Gallery() {
  const only = new URLSearchParams(window.location.search).get('section');
  const shown = only ? sections.filter((s) => s.id === only) : sections;
  const screen = shown.length === 1 && shown[0]?.screen ? shown[0] : undefined;
  if (screen)
    return (
      <section id={screen.id} aria-label={screen.title}>
        {screen.content}
      </section>
    );
  return (
    <Container size={1360} py="lg">
      <Title order={1} mb="lg">
        Gallery
      </Title>
      {shown.map(({ id, title, content }) => (
        <section key={id} id={id} aria-label={title}>
          <Title order={2} mb="md">
            {title}
          </Title>
          {content}
        </section>
      ))}
    </Container>
  );
}
