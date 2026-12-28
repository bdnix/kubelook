import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';
import { DataTable } from '../../components/Page';
import { formatAge } from '../../lib/age';
import { eventCount, eventMessage, eventTime } from '../../lib/events';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';

/** The events of the object, newest first (the caller filters and sorts). */
export function EventsTab({ events, now }: { events: K8sObject[]; now: number }) {
  if (events.length === 0)
    return <EmptyState title="No events.">The cluster keeps events for a short time only.</EmptyState>;
  return (
    <DataTable label="Events">
      <thead>
        <tr>
          <th>Type</th>
          <th>Reason</th>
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
            <td>{eventMessage(e)}</td>
            <td>{eventCount(e)}</td>
            <td>{formatAge(eventTime(e), now)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}
