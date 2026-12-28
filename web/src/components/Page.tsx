import type { ReactNode } from 'react';
import './page.css';

// What the screens are made of: a page header, sections, cards, facts, tables, rows and numbers. Their looks are in
// page.css, so a screen only says what it shows.

/** The title of a page with an optional count and note on the left, and the page's controls on the right. */
export function PageHeader({
  title,
  count,
  note,
  children,
}: {
  title: string;
  count?: number | undefined;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="kl-page-header">
      <div className="kl-page-title">
        <h1>{title}</h1>
        {count !== undefined && <span className="kl-count">{count}</span>}
      </div>
      {children && <div className="kl-toolbar">{children}</div>}
      {note && <p className="kl-note">{note}</p>}
    </div>
  );
}

/** A named part of a page or of the details, with its heading. A card stands on its own in a border. */
export function Section({
  title,
  label,
  level = 2,
  card,
  wide,
  actions,
  children,
}: {
  title: string;
  /** The accessible name, when it says more than the heading. */
  label?: string;
  level?: 2 | 3 | 4;
  card?: boolean;
  /** Takes the whole width of a grid of cards. */
  wide?: boolean;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const Heading = `h${level}` as const;
  return (
    <section
      aria-label={label ?? title}
      className="kl-section"
      data-card={card || undefined}
      data-wide={wide || undefined}
    >
      <div className="kl-section-head">
        <Heading>{title}</Heading>
        {actions && <div className="kl-toolbar">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Cards side by side, as many as fit. */
export function Cards({ children }: { children: ReactNode }) {
  return <div className="kl-cards">{children}</div>;
}

/** Controls in one row, wrapping when there is no room. */
export function Toolbar({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="kl-toolbar" {...(label && { role: 'group', 'aria-label': label })}>
      {children}
    </div>
  );
}

/** Names and values, one under the other. A fact without a value is left out. */
export function Facts({ items }: { items: (readonly [label: string, value: ReactNode] | false)[] }) {
  const shown = items.filter(
    (i): i is readonly [string, ReactNode] =>
      i !== false && i[1] !== '' && i[1] !== undefined && i[1] !== null,
  );
  if (shown.length === 0) return null;
  return (
    <dl className="kl-facts">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A small table that shows all its rows; long live lists use Table. The children are thead and tbody. */
export function DataTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kl-data">
      <table aria-label={label}>{children}</table>
    </div>
  );
}

export type Tone = 'ok' | 'warning' | 'error' | 'unknown';

/** Counts side by side: the number large, its name under it, in a status colour when it needs attention. */
export function Stats({ items }: { items: { label: string; value: ReactNode; tone?: Tone | undefined }[] }) {
  return (
    <ul className="kl-stats">
      {items.map((i) => (
        <li key={i.label}>
          {`${i.label} `}
          <strong style={i.tone && { color: `var(--kl-status-${i.tone})` }}>{i.value}</strong>
        </li>
      ))}
    </ul>
  );
}
