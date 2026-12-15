import type { ReactNode } from 'react';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { StatusBadge } from '../components/StatusBadge';
import type { Severity } from '../kinds/types';

const severities: Severity[] = ['ok', 'warning', 'error', 'unknown'];
const ignore = () => undefined;

/** Each shared component in its states, in the order the design is approved (PLAN.md §3.4). */
const sections: { title: string; content: ReactNode }[] = [
  {
    title: 'Button',
    content: (
      <>
        <Button>Save</Button> <Button disabled>Save</Button>
      </>
    ),
  },
  {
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
  return (
    <main>
      <h1>Gallery</h1>
      {sections.map(({ title, content }) => (
        <section key={title} aria-label={title}>
          <h2>{title}</h2>
          {content}
        </section>
      ))}
    </main>
  );
}
