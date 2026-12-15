import { Container, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { StatusBadge } from '../components/StatusBadge';
import type { Severity } from '../kinds/types';
import { TokenSheet } from './TokenSheet';

const severities: Severity[] = ['ok', 'warning', 'error', 'unknown'];
const ignore = () => undefined;

/**
 * The sections of the gallery, in the order the owner approves them (PLAN.md §3.4). `gallery.html?section=<id>`
 * shows one section, which is what a screenshot test takes.
 */
const sections: { id: string; title: string; content: ReactNode }[] = [
  { id: 'tokens', title: 'Tokens', content: <TokenSheet /> },
  {
    id: 'button',
    title: 'Button',
    content: (
      <>
        <Button>Save</Button> <Button disabled>Save</Button>
      </>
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
