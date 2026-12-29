import { eventSubject, eventTime } from '../../lib/events';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { EventsTab } from '../details/EventsTab';

const KINDS = new Set(['NodeClaim', 'NodePool', 'NodeOverlay']);

const isKarpenters = (e: K8sObject) =>
  KINDS.has(eventSubject(e).kind) || getString(e, 'reportingController').includes('karpenter');

/** The events of Karpenter and about its objects, newest first, as Karpenter words them. */
export function KarpenterEvents({
  cluster,
  events,
  now,
}: {
  cluster: string;
  events: K8sObject[];
  now: number;
}) {
  const shown = events
    .filter(isKarpenters)
    .sort((a, b) => (Date.parse(eventTime(b)) || 0) - (Date.parse(eventTime(a)) || 0));
  return (
    <div className="kl-stack">
      <p className="kl-dim">
        Kubernetes keeps events for a short time only, so this lists only the events the cluster still holds.
      </p>
      <EventsTab events={shown} now={now} cluster={cluster} />
    </div>
  );
}
