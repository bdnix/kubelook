import { Banner } from '../../components/Banner';
import { Facts, Section } from '../../components/Page';
import { Link } from 'react-router';
import { getArray, getString } from '../../lib/path';
import { resourcePath } from '../../lib/paths';
import type { K8sObject } from '../../state/live';

const labelOf = (o: K8sObject, key: string) =>
  ((o.metadata as { labels?: Record<string, string> } | undefined)?.labels ?? {})[key] ?? '';

/** The Karpenter section of a NodeClaim: lifecycle, facts, links, and why it is not ready. */
export function NodeClaimDetails({ cluster, object }: { cluster: string; object: K8sObject }) {
  const conditions = getArray(object, 'status.conditions');
  const falseOne = conditions.find((c) => getString(c, 'status') === 'False');
  const node = getString(object, 'status.nodeName');
  const pool = labelOf(object, 'karpenter.sh/nodepool');
  const classRef = (
    object.spec as { nodeClassRef?: { group?: string; kind?: string; name?: string } } | undefined
  )?.nodeClassRef;
  const link = (group: string, kind: string, name: string) => (
    <Link to={resourcePath({ cluster, group: group || 'core', kind, name })}>{name}</Link>
  );
  return (
    <Section title="Karpenter" level={3}>
      {falseOne !== undefined && (
        <Banner kind="warning" title="Why it is not ready">
          {getString(falseOne, 'message') || getString(falseOne, 'reason') || getString(falseOne, 'type')}
        </Banner>
      )}
      <ul className="kl-chips" aria-label="Lifecycle">
        {['Launched', 'Registered', 'Initialized', 'Drifted'].map((t) => {
          const c = conditions.find((x) => getString(x, 'type') === t);
          return c ? (
            <li
              key={t}
            >{`${t}: ${getString(c, 'status')}${getString(c, 'reason') ? ` (${getString(c, 'reason')})` : ''}`}</li>
          ) : null;
        })}
      </ul>
      <Facts
        items={[
          ['Instance type', labelOf(object, 'node.kubernetes.io/instance-type')],
          ['Capacity type', labelOf(object, 'karpenter.sh/capacity-type')],
          ['Zone', labelOf(object, 'topology.kubernetes.io/zone')],
          ['Provider ID', getString(object, 'status.providerID')],
          ['Image ID', getString(object, 'status.imageID')],
          [
            'Capacity',
            Object.entries(
              (object.status as { capacity?: Record<string, string> } | undefined)?.capacity ?? {},
            )
              .map(([k, v]) => `${k}: ${v}`)
              .join(', '),
          ],
          ['Node', node ? link('', 'Node', node) : 'not registered'],
          ['NodePool', pool ? link('karpenter.sh', 'NodePool', pool) : ''],
          [
            'Node class',
            classRef?.name && classRef.kind ? link(classRef.group ?? '', classRef.kind, classRef.name) : '',
          ],
        ]}
      />
    </Section>
  );
}
