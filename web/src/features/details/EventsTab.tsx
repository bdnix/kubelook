import { Link } from 'react-router';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';
import { DataTable } from '../../components/Page';
import { formatAge } from '../../lib/age';
import { eventCount, eventMessage, eventSubject, eventTime } from '../../lib/events';
import { getString } from '../../lib/path';
import { resourcePath } from '../../lib/paths';
import type { K8sObject } from '../../state/live';

/** A link to the object an event is about. */
function Subject({ cluster, event }: { cluster: string; event: K8sObject }) {
  const s = eventSubject(event);
  return <Link to={resourcePath({ cluster, ...s })}>{`${s.kind} ${s.name}`}</Link>;
}

/**
 * Events, newest first (the caller filters and sorts). With a cluster they are about several objects, and each row
 * links to its own.
 */
export function EventsTab({ events, now, cluster }: { events: K8sObject[]; now: number; cluster?: string }) {
  if (events.length === 0)
    return <EmptyState title="No events.">The cluster keeps events for a short time only.</EmptyState>;
  return (
    <DataTable label="Events">
      <thead>
        <tr>
          <th>Type</th>
          <th>Reason</th>
          {cluster !== undefined && <th>Object</th>}
          <th>Message</th>
          <th>Count</th>
          <th>Last seen</th>
        </tr>
      </thead>
      <tbody>
        {events.map((e) => (
          <tr key={getString(e, 'metadata.uid') || getString(e, 'metadata.name')}>
            <td>
              <StatusBadge
                status={{
                  text: getString(e, 'type'),
                  severity: getString(e, 'type') === 'Warning' ? 'warning' : 'ok',
                }}
              />
            </td>
            <td>{getString(e, 'reason')}</td>
            {cluster !== undefined && (
              <td>
                <Subject cluster={cluster} event={e} />
              </td>
            )}
            <td>{eventMessage(e)}</td>
            <td>{eventCount(e)}</td>
            <td>{formatAge(eventTime(e), now)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}
