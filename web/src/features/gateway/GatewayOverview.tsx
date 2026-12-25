import { gatewayState, type GatewayState } from '../../kinds/gatewayapi';
import { DataTable, Section } from '../../components/Page';
import { formatAge } from '../../lib/age';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';

const when = (e: K8sObject) =>
  getString(e, 'lastTimestamp') || getString(e, 'eventTime') || getString(e, 'metadata.creationTimestamp');

/** Counts per kind and state, and the events of the Gateway API objects. */
export function GatewayOverview({
  kinds,
  events,
  now,
}: {
  kinds: { kind: string; objects: K8sObject[] }[];
  events: K8sObject[];
  now: number;
}) {
  if (kinds.length === 0) return <p>This cluster serves no Gateway API kinds.</p>;
  return (
    <>
      <DataTable label="Gateway API objects">
        <thead>
          <tr>
            {['Kind', 'Ready', 'Not Ready', 'In Progress', 'Unknown'].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {kinds.map(({ kind, objects }) => {
            const count = (s: GatewayState) => objects.filter((o) => gatewayState(o) === s).length;
            return (
              <tr key={kind}>
                <td>{kind}</td>
                <td>{count('ready')}</td>
                <td style={count('notReady') > 0 ? { color: 'var(--kl-status-error)' } : undefined}>
                  {count('notReady')}
                </td>
                <td>{count('inProgress')}</td>
                <td>{count('unknown')}</td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      <Section title="Events">
        {events.length === 0 && <p className="kl-dim">No events.</p>}
        <ul className="kl-rows" aria-label="Events">
          {events.map((e, i) => (
            <li key={i}>
              <strong>{getString(e, 'reason')}</strong> {getString(e, 'message') || getString(e, 'note')}{' '}
              {formatAge(when(e), now)}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
