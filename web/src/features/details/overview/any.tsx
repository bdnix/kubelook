import { IconClock, IconTag } from '@tabler/icons-react';
import { useState } from 'react';
import { Panel, Tile, Tiles } from '../../../components/Dashboard';
import { SafeLink } from '../../../components/SafeLink';
import { SEVERITY } from '../../../components/StatusBadge';
import { kindLook } from '../../../kinds/icons';
import { getKind } from '../../../kinds/registry';
import type { Severity, Status } from '../../../kinds/types';
import { formatAge } from '../../../lib/age';
import { get, getArray, getString } from '../../../lib/path';
import type { K8sObject } from '../../../state/live';
import { Chip, Facts, Text } from './shared';

/** A date as the time until or since it, with the day; other text as it is. */
function readable(text: string, now: number): string {
  if (!/^\d{4}-\d\d-\d\dT/.test(text)) return text;
  const days = Math.round((Date.parse(text) - now) / 86_400_000);
  const day = text.slice(0, 10);
  if (days === 0) return `today (${day})`;
  return days > 0 ? `in ${days} days (${day})` : `${-days} days ago (${day})`;
}

/**
 * For every other kind: its status and the columns of its list, short ones as tiles and the rest as facts, so an
 * overview is never empty. What a condition says is left to the conditions below.
 */
export function AnyKind({
  group,
  kind,
  object,
  now,
}: {
  group: string;
  kind: string;
  object: K8sObject;
  now: number;
}) {
  const descriptor = getKind(group, kind);
  const { Icon: I, colour } = kindLook(kind);
  const conditions = getArray(object, 'status.conditions');
  const ready = conditions.find((c) => getString(c, 'type') === 'Ready');
  const status: Status | undefined =
    descriptor.status?.(object) ??
    (ready === undefined
      ? undefined
      : {
          text: getString(ready, 'status') === 'True' ? 'Ready' : getString(ready, 'reason') || 'Not ready',
          severity: (getString(ready, 'status') === 'True' ? 'ok' : 'error') as Severity,
        });
  const cells = descriptor.columns
    .filter((c) => !['name', 'namespace', 'age'].includes(c.id))
    .map((c) => ({
      title: c.title.replace(/^ScaleTarget/, 'Target '),
      text: readable(String(c.text?.(object, now) ?? c.value(object, now)), now),
    }))
    .filter(
      (c) => c.text !== '' && c.text !== status?.text && !['True', 'False', 'Unknown'].includes(c.text),
    );
  const short = (t: string) => /^[\d.]+[A-Za-z]{0,2}$/.test(t);
  return (
    <>
      <Tiles>
        {status && status.text !== '' && (
          <Tile
            icon={SEVERITY[status.severity].Icon}
            label="Status"
            value={<Text>{status.text}</Text>}
            tone={status.severity}
          />
        )}
        {cells
          .filter((c) => short(c.text))
          .map((c) => (
            <Tile key={c.title} icon={I} colour={colour} label={c.title} value={c.text} />
          ))}
        <Tile
          icon={IconClock}
          colour="var(--series-other)"
          label="Age"
          value={formatAge(getString(object, 'metadata.creationTimestamp'), now)}
        />
      </Tiles>
      {cells.some((c) => !short(c.text)) && (
        <Panel title="Details" icon={I}>
          <Facts items={cells.filter((c) => !short(c.text)).map((c) => [c.title, c.text])} />
        </Panel>
      )}
    </>
  );
}

const MAX_VALUE = 200;

function Annotation({ value }: { value: string }) {
  const [open, setOpen] = useState(false);
  const long = value.length > MAX_VALUE;
  if (/^https?:\/\//.test(value) && !long) return <SafeLink href={value}>{value}</SafeLink>;
  return (
    <>
      <span>{long && !open ? `${value.slice(0, MAX_VALUE)}…` : value}</span>{' '}
      {long && (
        <button type="button" className="kl-link" onClick={() => setOpen(!open)}>
          {open ? 'show less' : 'show more'}
        </button>
      )}
    </>
  );
}

/** The labels and annotations of an object. */
export function Tags({ object }: { object: K8sObject }) {
  const pairs = (k: string) =>
    Object.entries((get(object, `metadata.${k}`) ?? {}) as Record<string, unknown>)
      .map(([name, v]) => [name, String(v)] as const)
      .sort(([a], [b]) => a.localeCompare(b));
  const [labels, notes] = [pairs('labels'), pairs('annotations')];
  if (labels.length + notes.length === 0) return null;
  return (
    <Panel title="Labels and annotations" icon={IconTag}>
      <ul className="dash-chips" aria-label="Labels">
        {labels.map(([k, v]) => (
          <li key={k}>
            <Chip hue="var(--series-other)">{`${k}=${v}`}</Chip>
          </li>
        ))}
      </ul>
      {notes.length > 0 && (
        <div className="dash-notes">
          <Facts items={notes.map(([k, v]) => [k, <Annotation key={k} value={v} />])} />
        </div>
      )}
    </Panel>
  );
}
