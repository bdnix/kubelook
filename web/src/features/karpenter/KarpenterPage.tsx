import { CONDITIONS, listFields } from '../../kinds/columns';
import { eventsKind } from '../../kinds/core/cluster';
import { Tabs } from '../../components/Tabs';
import { useState } from 'react';
import { findResource, useDiscovery } from '../../api/discovery';
import { useNow } from '../../lib/clock';
import { useLive } from '../../state/useLive';
import { KarpenterEvents } from './KarpenterEvents';
import { KarpenterOverview } from './Overview';
import { Topology } from './Topology';

const MINUTE = 60_000;
type Tab = 'Overview' | 'Topology' | 'Events';
/** What the page reads of a node; a whole one also lists every image on it. */
const NODE_FIELDS = ['metadata.labels', 'status.capacity', ...CONDITIONS];

const TABS: Tab[] = ['Overview', 'Topology', 'Events'];

/** The Karpenter module: overview, topology and events, from live lists. */
export function KarpenterPage({ cluster }: { cluster: string }) {
  const discovery = useDiscovery(cluster);
  const [tab, setTab] = useState<Tab>('Overview');
  const now = useNow(MINUTE);
  const overlay = discovery.data ? findResource(discovery.data, 'karpenter.sh', 'NodeOverlay') : undefined;
  const nodes = useLive({
    cluster,
    group: '',
    version: 'v1',
    resource: 'nodes',
    namespace: '',
    fields: NODE_FIELDS,
  });
  const pools = useLive({
    cluster,
    group: 'karpenter.sh',
    version: 'v1',
    resource: 'nodepools',
    namespace: '',
  });
  const claims = useLive({
    cluster,
    group: 'karpenter.sh',
    version: 'v1',
    resource: 'nodeclaims',
    namespace: '',
  });
  const overlays = useLive(
    overlay
      ? { cluster, group: 'karpenter.sh', version: overlay.version, resource: 'nodeoverlays', namespace: '' }
      : undefined,
  );
  const events = useLive(
    tab === 'Events'
      ? {
          cluster,
          group: 'events.k8s.io',
          version: 'v1',
          resource: 'events',
          namespace: '',
          fields: listFields(eventsKind),
        }
      : undefined,
  );
  return (
    <>
      <Tabs label="Karpenter" tabs={TABS.map((t) => ({ id: t, title: t }))} value={tab} onChange={setTab}>
        {tab === 'Overview' && (
          <KarpenterOverview
            cluster={cluster}
            nodes={nodes.items}
            pools={pools.items}
            claims={claims.items}
            overlays={overlays.items}
            now={now}
          />
        )}
        {tab === 'Topology' && <Topology nodes={nodes.items} />}
        {tab === 'Events' && <KarpenterEvents cluster={cluster} events={events.items} now={now} />}
      </Tabs>
    </>
  );
}
