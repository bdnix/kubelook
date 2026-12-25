import { Banner } from '../../components/Banner';
import { formatAge } from '../../lib/age';
import { DataTable, Facts, Section } from '../../components/Page';
import { useState } from 'react';
import { Link } from 'react-router';
import { SafeLink } from '../../components/SafeLink';
import { labelString } from '../../kinds/columns';
import { formatBytes, parseQuantity } from '../../lib/quantity';
import { get, getArray, getString } from '../../lib/path';
import { groupOf, type ChainLink } from '../../lib/owners';
import { resourcePath } from '../../lib/paths';
import { podsForService, podsMountingClaim, servicesOfIngress } from '../../lib/related';
import type { K8sObject } from '../../state/live';
import { CertificateDetails, mayHoldCertificates } from '../secrets/CertificateDetails';
import { SecretData } from '../secrets/SecretData';
import { TrivyReportSection, WorkloadTrivy } from '../trivy/TrivySections';
import { SecretOperatorBanner } from '../vaultsecrets/SecretOperatorBanner';
import { VaultSecretOverview } from '../vaultsecrets/VaultSecretOverview';
import { NodeClaimDetails } from '../karpenter/NodeClaimDetails';
import { NodeKarpenterSection } from '../karpenter/NodeKarpenterSection';
import { FluxOverview } from '../flux/FluxOverview';
import { findFluxKind } from '../../kinds/flux';
import { CustomResourceOverview } from '../crds/CustomResourceOverview';
import { isBuiltInGroup } from '../crds/customKinds';
import { isKnownKind } from '../../kinds/registry';
import { Conditions } from './Conditions';
import { ContainerList } from './ContainerList';
import { OwnerChain } from './OwnerChain';

const MAX_VALUE = 200;
const WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet'];

function Annotation({ name, value }: { name: string; value: string }) {
  const [open, setOpen] = useState(false);
  const long = value.length > MAX_VALUE;
  const text = long && !open ? `${value.slice(0, MAX_VALUE)}…` : value;
  const isUrl = /^https?:\/\//.test(value);
  return (
    <li>
      <strong>{name}</strong>:{' '}
      {isUrl && !long ? <SafeLink href={value}>{value}</SafeLink> : <span>{text}</span>}
      {long && (
        <button type="button" className="kl-link" onClick={() => setOpen(!open)}>
          {open ? 'show less' : 'show more'}
        </button>
      )}
    </li>
  );
}

function Pairs({ title, pairs }: { title: string; pairs: Record<string, string> }) {
  const entries = Object.entries(pairs).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return null;
  return (
    <Section title={title} level={3}>
      <ul className={title === 'Annotations' ? 'kl-rows' : 'kl-chips'}>
        {entries.map(([k, v]) =>
          title === 'Annotations' ? (
            <Annotation key={k} name={k} value={v} />
          ) : (
            <li key={k}>{`${k}=${v}`}</li>
          ),
        )}
      </ul>
    </Section>
  );
}

function stringMap(v: unknown): Record<string, string> {
  if (v === null || typeof v !== 'object') return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, String(val)]));
}

function quantities(o: K8sObject, path: string): [string, string][] {
  const m = get(o, path);
  if (m === null || typeof m !== 'object') return [];
  return Object.entries(m as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [
      k,
      k === 'memory' || k === 'ephemeral-storage' ? formatBytes(parseQuantity(String(v))) : String(v),
    ]);
}

interface Props {
  cluster: string;
  group: string;
  kind: string;
  object: K8sObject;
  now: number;
  chain: ChainLink[];
  /** The live pods of the object's namespace, for Services, claims and workloads. */
  pods: K8sObject[];
}

/** Why a container of the pod does not start, in the kubelet's words. */
export function PodProblem({ pod }: { pod: K8sObject }) {
  const waiting = getArray(pod, 'status.containerStatuses').find(
    (s) =>
      getString(s, 'state.waiting.reason') !== '' &&
      !['ContainerCreating', 'PodInitializing'].includes(getString(s, 'state.waiting.reason')),
  );
  if (waiting === undefined) return null;
  const reason = getString(waiting, 'state.waiting.reason');
  return (
    <Banner kind="error" title={`Container ${getString(waiting, 'name')} does not start`}>
      {getString(waiting, 'state.waiting.message') || reason}
    </Banner>
  );
}

function PodSection({ cluster, pod, now }: { cluster: string; pod: K8sObject; now: number }) {
  const node = getString(pod, 'spec.nodeName');
  return (
    <Section title="Pod" level={3}>
      <Facts
        items={[
          [
            'Node',
            node && <Link to={resourcePath({ cluster, group: '', kind: 'Node', name: node })}>{node}</Link>,
          ],
          ['Pod IP', getString(pod, 'status.podIP')],
          ['QoS class', getString(pod, 'status.qosClass')],
          ['Created', `${formatAge(getString(pod, 'metadata.creationTimestamp'), now)} ago`],
          ['Service account', getString(pod, 'spec.serviceAccountName')],
          ['Restart policy', getString(pod, 'spec.restartPolicy')],
        ]}
      />
    </Section>
  );
}

function WorkloadSection({ object }: { object: K8sObject }) {
  const strategy = getString(object, 'spec.strategy.type') || getString(object, 'spec.updateStrategy.type');
  const desired = get(object, 'spec.replicas');
  return (
    <Section title="Workload" level={3}>
      <Facts
        items={[
          ['Strategy', strategy],
          typeof desired === 'number' && [
            'Replicas',
            `${String(get(object, 'status.readyReplicas') ?? 0)} ready of ${desired}`,
          ],
          ['Selector', labelString(get(object, 'spec.selector.matchLabels'))],
        ]}
      />
    </Section>
  );
}

function NodeSection({ object }: { object: K8sObject }) {
  const taints = getArray(object, 'spec.taints').map(
    (t) =>
      `${getString(t, 'key')}${getString(t, 'value') ? `=${getString(t, 'value')}` : ''}:${getString(t, 'effect')}`,
  );
  const capacity = quantities(object, 'status.capacity');
  const allocatable = new Map(quantities(object, 'status.allocatable'));
  const pressure = getArray(object, 'status.conditions').filter(
    (c) => /Pressure$|NetworkUnavailable$/.test(getString(c, 'type')) && getString(c, 'status') === 'True',
  );
  return (
    <Section title="Node" level={3}>
      <Facts
        items={[
          ['Taints', taints.join(', ') || 'none'],
          ['Pressure', pressure.map((c) => getString(c, 'type')).join(', ') || 'none'],
          ['Kubelet', getString(object, 'status.nodeInfo.kubeletVersion')],
          ['Operating system', getString(object, 'status.nodeInfo.osImage')],
          ['Architecture', getString(object, 'status.nodeInfo.architecture')],
        ]}
      />
      <DataTable label="Resources">
        <thead>
          <tr>
            <th>Resource</th>
            <th data-end>Capacity</th>
            <th data-end>Allocatable</th>
          </tr>
        </thead>
        <tbody>
          {capacity.map(([k, v]) => (
            <tr key={k}>
              <td>{k}</td>
              <td data-end>{v}</td>
              <td data-end>{allocatable.get(k) ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Section>
  );
}

function PodLinks({ cluster, label, pods }: { cluster: string; label: string; pods: K8sObject[] }) {
  return (
    <Section title={label} level={3}>
      {pods.length === 0 ? (
        <p>None</p>
      ) : (
        <ul className="kl-rows">
          {pods.map((p) => (
            <li key={getString(p, 'metadata.uid') || getString(p, 'metadata.name')}>
              <Link
                to={resourcePath({
                  cluster,
                  namespace: getString(p, 'metadata.namespace'),
                  group: '',
                  kind: 'Pod',
                  name: getString(p, 'metadata.name'),
                })}
              >
                {getString(p, 'metadata.name')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ServiceSection({
  cluster,
  object,
  pods,
}: {
  cluster: string;
  object: K8sObject;
  pods: K8sObject[];
}) {
  const ports = getArray(object, 'spec.ports').map(
    (p) =>
      `${getString(p, 'name') || 'port'}: ${String(get(p, 'port'))}→${String(get(p, 'targetPort') ?? '')}/${getString(p, 'protocol') || 'TCP'}`,
  );
  return (
    <>
      <Section title="Ports" level={3}>
        <ul className="kl-rows">
          {ports.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </Section>
      <PodLinks cluster={cluster} label="Matched pods" pods={podsForService(object, pods)} />
    </>
  );
}

function IngressSection({ cluster, object }: { cluster: string; object: K8sObject }) {
  const ns = getString(object, 'metadata.namespace');
  const rules = getArray(object, 'spec.rules').flatMap((r) =>
    getArray(r, 'http.paths').map((p) => ({
      host: getString(r, 'host'),
      path: getString(p, 'path') || '/',
      service: getString(p, 'backend.service.name'),
    })),
  );
  return (
    <Section title="Rules" level={3}>
      <ul className="kl-rows">
        {rules.map((r, i) => (
          <li key={`${r.host}${r.path}${i}`}>
            {`${r.host || '*'}${r.path} → `}
            {r.service ? (
              <Link
                to={resourcePath({ cluster, namespace: ns, group: '', kind: 'Service', name: r.service })}
              >
                {r.service}
              </Link>
            ) : (
              'no service'
            )}
          </li>
        ))}
      </ul>
      {servicesOfIngress(object).length === 0 && <p>No backends</p>}
    </Section>
  );
}

function ClaimSection({ cluster, object, pods }: { cluster: string; object: K8sObject; pods: K8sObject[] }) {
  const volume = getString(object, 'spec.volumeName');
  return (
    <>
      <Section title="Volume" level={3}>
        {volume ? (
          <Link to={resourcePath({ cluster, group: '', kind: 'PersistentVolume', name: volume })}>
            {volume}
          </Link>
        ) : (
          <p>Not bound</p>
        )}
      </Section>
      <PodLinks cluster={cluster} label="Mounted by" pods={podsMountingClaim(object, pods)} />
    </>
  );
}

/** What the object is: labels, annotations, conditions, owners and a section for its kind. */
export function OverviewTab({ cluster, group, kind, object, now, chain, pods }: Props) {
  const namespace = getString(object, 'metadata.namespace');
  const isCore = group === '' || group === 'core';
  return (
    <div className="kl-stack">
      <OwnerChain chain={chain} cluster={cluster} namespace={namespace} />
      {isCore && kind === 'Pod' && <PodSection cluster={cluster} pod={object} now={now} />}
      {isCore && kind === 'Pod' && <ContainerList pod={object} />}
      {isCore && kind === 'Node' && <NodeSection object={object} />}
      {WORKLOADS.includes(kind) && groupOf(getString(object, 'apiVersion')) === 'apps' && (
        <WorkloadSection object={object} />
      )}
      {findFluxKind(group, kind) && (
        <FluxOverview cluster={cluster} group={group} kind={kind} object={object} now={now} />
      )}
      {!isBuiltInGroup(group) && !isKnownKind(group, kind) && (
        <CustomResourceOverview cluster={cluster} group={group} kind={kind} object={object} />
      )}
      {isCore && kind === 'Secret' && (
        <>
          <SecretOperatorBanner cluster={cluster} secret={object} />
          <SecretData cluster={cluster} secret={object} />
          <CertificateDetails
            cluster={cluster}
            namespace={namespace}
            name={getString(object, 'metadata.name')}
            enabled={mayHoldCertificates(object)}
          />
        </>
      )}
      {group === 'ricoberger.de' && kind === 'VaultSecret' && (
        <VaultSecretOverview cluster={cluster} object={object} now={now} />
      )}
      {group === 'aquasecurity.github.io' && kind.endsWith('Report') && (
        <TrivyReportSection cluster={cluster} kind={kind} object={object} />
      )}
      {(WORKLOADS.includes(kind) || (isCore && kind === 'Pod')) && (
        <WorkloadTrivy
          cluster={cluster}
          kind={kind}
          name={getString(object, 'metadata.name')}
          namespace={namespace}
        />
      )}
      {isCore && kind === 'Node' && <NodeKarpenterSection cluster={cluster} node={object} />}
      {group === 'karpenter.sh' && kind === 'NodeClaim' && (
        <NodeClaimDetails cluster={cluster} object={object} />
      )}
      {isCore && kind === 'Service' && <ServiceSection cluster={cluster} object={object} pods={pods} />}
      {kind === 'Ingress' && <IngressSection cluster={cluster} object={object} />}
      {isCore && kind === 'PersistentVolumeClaim' && (
        <ClaimSection cluster={cluster} object={object} pods={pods} />
      )}
      <Pairs title="Labels" pairs={stringMap(get(object, 'metadata.labels'))} />
      <Pairs title="Annotations" pairs={stringMap(get(object, 'metadata.annotations'))} />
      {!findFluxKind(group, kind) && (
        <Conditions conditions={getArray(object, 'status.conditions')} now={now} />
      )}
    </div>
  );
}
