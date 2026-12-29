import { Banner } from '../../components/Banner';
import type { ReactNode } from 'react';
import { findFluxKind } from '../../kinds/flux';
import { isKnownKind } from '../../kinds/registry';
import type { ChainLink } from '../../lib/owners';
import { getArray, getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { CustomResourceOverview } from '../crds/CustomResourceOverview';
import { isBuiltInGroup } from '../crds/customKinds';
import { FluxOverview } from '../flux/FluxOverview';
import { NodeClaimDetails } from '../karpenter/NodeClaimDetails';
import { NodeKarpenterSection } from '../karpenter/NodeKarpenterSection';
import { CertificateDetails, mayHoldCertificates } from '../secrets/CertificateDetails';
import { SecretData } from '../secrets/SecretData';
import { ReportDetails } from '../trivy/ReportDetails';
import { WorkloadTrivy } from '../trivy/TrivySections';
import { SecretOperatorBanner } from '../vaultsecrets/SecretOperatorBanner';
import { VaultSecretOverview } from '../vaultsecrets/VaultSecretOverview';
import { Conditions } from './Conditions';
import { OwnerChain } from './OwnerChain';
import { AccountView, BindingView, RoleView } from './overview/access';
import { AnyKind, Tags } from './overview/any';
import { NamespaceView, NodeView } from './overview/cluster';
import { ConfigMapView, LimitRangeView, QuotaView } from './overview/config';
import { EndpointsView, IngressView, PolicyView, ServiceView } from './overview/network';
import { nameOf, RBAC, spaceOf } from './overview/shared';
import { ClaimView, StorageClassView, VolumeView } from './overview/storage';
import { CronJobView, HpaView, JobView, PdbView, PodView, Workload } from './overview/workloads';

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

/** The kinds with an overview of their own, by `<group>/<kind>`. */
const VIEWS: Record<string, (p: Props) => ReactNode> = {
  '/Pod': (p) => <PodView {...p} />,
  '/Node': (p) => <NodeView {...p} />,
  '/Namespace': (p) => <NamespaceView {...p} />,
  'apps/Deployment': (p) => <Workload {...p} />,
  'apps/StatefulSet': (p) => <Workload {...p} />,
  'apps/DaemonSet': (p) => <Workload {...p} />,
  'apps/ReplicaSet': (p) => <Workload {...p} />,
  'batch/Job': (p) => <JobView {...p} />,
  'batch/CronJob': (p) => <CronJobView {...p} />,
  'autoscaling/HorizontalPodAutoscaler': (p) => <HpaView {...p} />,
  'policy/PodDisruptionBudget': (p) => <PdbView {...p} />,
  '/ConfigMap': (p) => <ConfigMapView {...p} />,
  '/ResourceQuota': (p) => <QuotaView {...p} />,
  '/LimitRange': (p) => <LimitRangeView {...p} />,
  '/Service': (p) => <ServiceView {...p} />,
  '/Endpoints': (p) => <EndpointsView {...p} />,
  'networking.k8s.io/Ingress': (p) => <IngressView {...p} />,
  'networking.k8s.io/NetworkPolicy': (p) => <PolicyView {...p} />,
  '/PersistentVolumeClaim': (p) => <ClaimView {...p} />,
  '/PersistentVolume': (p) => <VolumeView {...p} />,
  'storage.k8s.io/StorageClass': (p) => <StorageClassView {...p} />,
  [`${RBAC}/Role`]: (p) => <RoleView {...p} />,
  [`${RBAC}/ClusterRole`]: (p) => <RoleView {...p} />,
  [`${RBAC}/RoleBinding`]: (p) => <BindingView {...p} />,
  [`${RBAC}/ClusterRoleBinding`]: (p) => <BindingView {...p} />,
  '/ServiceAccount': (p) => <AccountView {...p} />,
};

const TRIVY_FOR = ['/Pod', 'apps/Deployment', 'apps/StatefulSet', 'apps/DaemonSet', 'apps/ReplicaSet'];

/** What modules and special kinds add to an overview. */
function Extras({ cluster, group, kind, object, now }: Props) {
  const part = { cluster, object, now };
  return (
    <>
      {findFluxKind(group, kind) && <FluxOverview {...part} group={group} kind={kind} />}
      {!isBuiltInGroup(group) && !isKnownKind(group, kind) && (
        <CustomResourceOverview cluster={cluster} group={group} kind={kind} object={object} />
      )}
      {group === '' && kind === 'Secret' && (
        <>
          <SecretOperatorBanner cluster={cluster} secret={object} />
          <SecretData cluster={cluster} secret={object} />
          <CertificateDetails
            cluster={cluster}
            namespace={spaceOf(object)}
            name={nameOf(object)}
            enabled={mayHoldCertificates(object)}
          />
        </>
      )}
      {group === 'ricoberger.de' && kind === 'VaultSecret' && <VaultSecretOverview {...part} />}
      {group === 'aquasecurity.github.io' && kind.endsWith('Report') && (
        <ReportDetails kind={kind} object={object} />
      )}
      {TRIVY_FOR.includes(`${group}/${kind}`) && (
        <WorkloadTrivy cluster={cluster} kind={kind} name={nameOf(object)} namespace={spaceOf(object)} />
      )}
      {group === '' && kind === 'Node' && <NodeKarpenterSection cluster={cluster} node={object} />}
      {group === 'karpenter.sh' && kind === 'NodeClaim' && (
        <NodeClaimDetails cluster={cluster} object={object} />
      )}
    </>
  );
}

/**
 * What the object is, at a glance: its numbers, what it is made of and what it belongs to. A kind without a view of its
 * own shows its status and the columns of its list, so no overview is empty.
 */
export function OverviewTab(props: Props) {
  const { cluster, kind, object, now, chain } = props;
  const group = props.group === 'core' ? '' : props.group;
  const p = { ...props, group };
  const view = VIEWS[`${group}/${kind}`];
  return (
    <div className="dash-page">
      <OwnerChain chain={chain} cluster={cluster} namespace={spaceOf(object)} />
      {view ? view(p) : <AnyKind group={group} kind={kind} object={object} now={now} />}
      <Extras {...p} />
      {!findFluxKind(group, kind) && (
        <Conditions conditions={getArray(object, 'status.conditions')} now={now} />
      )}
      <Tags object={object} />
    </div>
  );
}
