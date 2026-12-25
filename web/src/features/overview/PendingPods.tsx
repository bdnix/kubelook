import { Section } from '../../components/Page';
import { Link } from 'react-router';
import { clusterPath, resourcePath } from '../../lib/paths';
import type { PendingPod } from './triage';

/** Pending pods with the message of their latest FailedScheduling event. */
export function PendingPods({ cluster, pods }: { cluster: string; pods: PendingPod[] }) {
  return (
    <Section title="Pending pods" card>
      <p>
        <Link
          to={`${clusterPath(cluster)}/core/Pod?filter=${encodeURIComponent('status.phase = Pending')}`}
        >{`${pods.length} pending`}</Link>
      </p>
      <ul className="kl-rows">
        {pods.map((p) => (
          <li key={`${p.namespace}/${p.name}`}>
            <Link
              to={resourcePath({ cluster, namespace: p.namespace, group: 'core', kind: 'Pod', name: p.name })}
            >
              {p.name}
            </Link>{' '}
            <span className="kl-sub">{p.message}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
