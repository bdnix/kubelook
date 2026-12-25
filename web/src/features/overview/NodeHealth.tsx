import { Section, Stats } from '../../components/Page';
import { Link } from 'react-router';
import { clusterPath } from '../../lib/paths';
import type { NodeCounts } from './triage';

/** How many nodes are ready, not ready, cordoned or under pressure. */
export function NodeHealth({ cluster, counts }: { cluster: string; counts: NodeCounts }) {
  return (
    <Section title="Nodes" card>
      <p>
        <Link to={`${clusterPath(cluster)}/core/Node`}>{`${counts.total} nodes`}</Link>
      </p>
      <Stats
        items={[
          { label: 'Ready', value: counts.ready },
          { label: 'Not ready', value: counts.notReady, tone: counts.notReady > 0 ? 'error' : undefined },
          { label: 'Cordoned', value: counts.cordoned, tone: counts.cordoned > 0 ? 'warning' : undefined },
          {
            label: 'Under pressure',
            value: counts.underPressure,
            tone: counts.underPressure > 0 ? 'warning' : undefined,
          },
        ]}
      />
    </Section>
  );
}
