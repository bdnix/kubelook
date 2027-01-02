import { useState } from 'react';
import { useAccess } from '../../api/access';
import { Banner } from '../../components/Banner';
import { ACTIONS } from '../../kinds/actions';
import { get, getArray, getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { isActive } from '../jobs/jobs';
import { useJobs } from '../jobs/useJobs';
import { DrainDialog } from './DrainDialog';
import { useAction } from './useAction';

const NAMED = 5;

/** Whether a drain evicts the pod, as `podFilter` of the server decides. The pod of a static manifest belongs to its node. */
const isEvicted = (pod: K8sObject) =>
  !['Succeeded', 'Failed'].includes(getString(pod, 'status.phase')) &&
  !getArray(pod, 'metadata.ownerReferences').some((o) =>
    ['DaemonSet', 'Node'].includes(getString(o, 'kind')),
  );

/**
 * What is left of a drain that did not finish, from what the cluster shows: a node that takes no new pods, and pods that
 * are still on it. Nothing while this tab drains the node.
 */
export function CordonedNode({
  cluster,
  node,
  pods,
}: {
  cluster: string;
  node: K8sObject;
  pods: K8sObject[];
}) {
  const name = getString(node, 'metadata.name');
  const left = pods.filter(isEvicted).map((p) => getString(p, 'metadata.name'));
  const draining = useJobs().some(
    (j) => isActive(j) && j.cluster === cluster && j.type === 'drain' && j.target.name === name,
  );
  const shown = get(node, 'spec.unschedulable') === true && left.length > 0 && !draining;
  const target = { group: '', resource: 'nodes', namespace: '', name };
  const access = useAccess(cluster, [(ACTIONS.drain as (typeof ACTIONS)[string]).access(target)], shown);
  const { run, busy, error, reset } = useAction(cluster);
  const [asking, setAsking] = useState(false);
  const close = () => {
    setAsking(false);
    reset();
  };
  if (!shown) return null;
  const count = left.length === 1 ? '1 pod is' : `${left.length} pods are`;
  const names = left.slice(0, NAMED).join(', ');
  return (
    <>
      <Banner
        kind="warning"
        title={`This node takes no new pods, and ${count} still on it`}
        action={
          access.data?.[0]?.allowed ? { label: 'Continue drain', onClick: () => setAsking(true) } : undefined
        }
      >
        {left.length > NAMED ? `${names} and ${left.length - NAMED} more` : names}
      </Banner>
      {asking && (
        <DrainDialog
          node={name}
          busy={busy}
          error={error}
          onConfirm={() => void run('drain', { ...target, version: 'v1' }).then((ok) => ok && close())}
          onCancel={close}
        />
      )}
    </>
  );
}
