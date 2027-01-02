import { useMe } from '../../api/me';
import { podStatus } from '../../kinds/core/pods';
import { LogViewer } from '../logs/LogViewer';
import { IconX } from '@tabler/icons-react';
import { EmptyState } from '../../components/EmptyState';
import './details.css';
import { Toolbar } from '../../components/Page';
import { Tabs } from '../../components/Tabs';
import { Loading } from '../../components/Loading';
import { useEffect, useState } from 'react';
import { useAccess } from '../../api/access';
import { Banner } from '../../components/Banner';
import { Button, IconButton } from '../../components/Button';
import { StatusBadge } from '../../components/StatusBadge';
import { getKind } from '../../kinds/registry';
import { useNow } from '../../lib/clock';
import { getArray, getString } from '../../lib/path';
import { CLAIM_USERS, childrenOf, eventsFor, podsOfWorkload } from '../../lib/related';
import { logTab, useDock } from '../../state/dock';
import { annotationField } from '../../lib/fields';
import type { K8sObject } from '../../state/live';
import { POD_ROWS } from './PodRows';
import { ActionMenu } from '../actions/ActionMenu';
import type { Revision } from '../actions/RollbackDialog';
import { EditorTab } from '../editor/EditorTab';
import { DebugButton } from '../debug/DebugButton';
import { NodeShellButton } from '../debug/NodeShellButton';
import { FilesPanel } from '../files/FilesPanel';
import { ContainerPicker, runningContainers } from '../shell/ContainerPicker';
import { OpenShell } from '../shell/OpenShell';
import { EventsTab } from './EventsTab';
import { MetricsPanel } from '../metrics/MetricsPanel';
import { UsageRefresh } from '../metrics/UsageRefresh';
import { OverviewTab, PodProblem } from './OverviewTab';
import { RelatedTab } from './RelatedTab';
import { RelatedMap } from '../resourcemap/RelatedMap';
import { useFocusReturn, useKindItems, useObject, useOwnerChain, useResourceInfo } from './useDetails';

export type TabId = 'overview' | 'yaml' | 'events' | 'logs' | 'files' | 'related' | 'resources';

const MINUTE = 60_000;
const WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job'];
const NEEDS_PODS = ['Service', 'PersistentVolumeClaim', ...WORKLOADS];

export interface DrawerProps {
  cluster: string;
  group: string;
  kind: string;
  /** Empty for cluster-scoped kinds. */
  namespace: string;
  name: string;
  onClose: () => void;
  /** The tab shown first; a list's row menu can ask for the YAML. */
  initialTab?: TabId | undefined;
}

/** The kinds whose details have a map of the objects linked to them. */
const MAP_KINDS = ['Deployment', 'DaemonSet', 'StatefulSet', 'Pod', 'Service', 'Ingress'];
function hasMap(group: string, kind: string): boolean {
  const core = group === '' || group === 'core';
  if (kind === 'Pod' || kind === 'Service') return core;
  if (kind === 'VirtualService') return group === 'networking.istio.io';
  return MAP_KINDS.includes(kind) && !core;
}

function tabsFor(group: string, kind: string): { id: TabId; title: string }[] {
  const core = group === '' || group === 'core';
  const tabs: { id: TabId; title: string }[] = [
    { id: 'overview', title: 'Overview' },
    { id: 'yaml', title: 'YAML' },
    { id: 'events', title: 'Events' },
  ];
  if ((core && kind === 'Pod') || WORKLOADS.includes(kind)) tabs.push({ id: 'logs', title: 'Logs' });
  if (core && kind === 'Pod') tabs.push({ id: 'files', title: 'Files' });
  tabs.push({ id: 'related', title: 'Related' });
  if (hasMap(group, kind)) tabs.push({ id: 'resources', title: 'Resources' });
  return tabs;
}

/** What `revisionsOf` reads of a ReplicaSet. */
const REVISIONS = [
  annotationField('deployment.kubernetes.io/revision'),
  'spec.template.spec.containers.image',
];

/** The earlier revisions of a Deployment: its ReplicaSets with a revision annotation, except the current one. */
function revisionsOf(deployment: K8sObject, replicaSets: K8sObject[]): Revision[] {
  const key = 'deployment.kubernetes.io/revision';
  const annotations = (o: K8sObject) =>
    (o.metadata as { annotations?: Record<string, string> } | undefined)?.annotations ?? {};
  const current = annotations(deployment)[key];
  return replicaSets
    .map((rs) => ({
      revision: Number(annotations(rs)[key]),
      images: getArray(rs, 'spec.template.spec.containers').map((c) => getString(c, 'image')),
    }))
    .filter((r) => Number.isInteger(r.revision) && r.revision > 0 && String(r.revision) !== current)
    .sort((a, b) => b.revision - a.revision);
}

function PodFiles({ cluster, pod }: { cluster: string; pod: K8sObject }) {
  const containers = runningContainers(pod);
  const [chosen, setChosen] = useState<string>();
  const container = containers.some((c) => c.name === chosen) ? (chosen ?? '') : (containers[0]?.name ?? '');
  if (containers.length === 0) return <EmptyState title="No container of this pod is running." />;
  return (
    <div className="kl-stack">
      <ContainerPicker containers={containers} value={container} onChange={setChosen} />
      <FilesPanel
        target={{
          cluster,
          namespace: getString(pod, 'metadata.namespace'),
          pod: getString(pod, 'metadata.name'),
          container,
        }}
      />
    </div>
  );
}

/** The names of a pod's containers; one empty name, the default container, when there are none. */
function containersOf(pod: K8sObject): string[] {
  const names = getArray(pod, 'spec.containers')
    .map((c) => getString(c, 'name'))
    .filter((n) => n !== '');
  return names.length > 0 ? names : [''];
}

function LogsTab({
  cluster,
  kind,
  object,
  pods,
}: {
  cluster: string;
  kind: string;
  object: K8sObject;
  pods: K8sObject[];
}) {
  const open = useDock().open;
  const me = useMe();
  const maxLines = me.state === 'signedIn' ? me.me.limits.logsLiveBufferLines : 10000;
  const targets = kind === 'Pod' ? [object] : podsOfWorkload(object, pods);
  if (targets.length === 0) return <EmptyState title="No pods to show logs for." />;
  const only = kind === 'Pod' ? object : undefined;
  return (
    <div className="kl-stack">
      <ul className="kl-rows">
        {targets.map((p) => {
          const name = getString(p, 'metadata.name');
          return (
            <li key={getString(p, 'metadata.uid') || name}>
              <Button
                onClick={() =>
                  open(
                    logTab({
                      cluster,
                      namespace: getString(p, 'metadata.namespace'),
                      pod: name,
                      containers: containersOf(p),
                    }),
                  )
                }
              >{`Open logs for ${name}`}</Button>
              {!only && <span className="kl-dim">{podStatus(p)}</span>}
            </li>
          );
        })}
      </ul>
      {only && (
        <LogViewer
          key={getString(only, 'metadata.uid')}
          cluster={cluster}
          namespace={getString(only, 'metadata.namespace')}
          pod={getString(only, 'metadata.name')}
          containers={containersOf(only)}
          maxLines={maxLines}
        />
      )}
    </div>
  );
}

/** The right-hand drawer of one object: Overview, YAML, Events, Logs, Files and Related. */
export function DetailsDrawer({
  cluster,
  group,
  kind,
  namespace,
  name,
  onClose,
  initialTab = 'overview',
}: DrawerProps) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const state = useObject(cluster, group, kind, namespace, name);
  const object = state.state === 'found' || state.state === 'deleted' ? state.object : undefined;
  const now = useNow(MINUTE);
  const container = useFocusReturn();
  const chain = useOwnerChain(cluster, object);
  const info = useResourceInfo(cluster, group, kind);
  const update = useAccess(
    cluster,
    info ? [{ verb: 'update', group: info.group, resource: info.resource, namespace, name }] : [],
    info !== undefined,
  );

  const isCore = group === '' || group === 'core';
  const needPods = (isCore || WORKLOADS.includes(kind)) && NEEDS_PODS.includes(kind);
  const pods = useKindItems(cluster, '', 'Pod', namespace, object !== undefined && needPods, {
    fields: kind === 'PersistentVolumeClaim' ? [...POD_ROWS, ...CLAIM_USERS] : POD_ROWS,
  });
  const replicaSets = useKindItems(
    cluster,
    'apps',
    'ReplicaSet',
    namespace,
    object !== undefined && kind === 'Deployment',
    { fields: REVISIONS },
  );
  const jobs = useKindItems(cluster, 'batch', 'Job', namespace, object !== undefined && kind === 'CronJob', {
    fields: ['metadata.ownerReferences'],
  });
  const events = useKindItems(
    cluster,
    'events.k8s.io',
    'Event',
    namespace,
    object !== undefined && tab === 'events',
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape in a menu, a list or a dialog in front of the drawer closes that alone.
      const inFront = e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"]');
      if (e.key === 'Escape' && !inFront) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const descriptor = getKind(group, kind);
  const uid = object ? getString(object, 'metadata.uid') : '';
  const children = object ? childrenOf(uid, [...pods, ...replicaSets, ...jobs]) : [];
  const tabs = tabsFor(group, kind);

  return (
    <div
      ref={container as React.RefObject<HTMLDivElement>}
      tabIndex={-1}
      aria-label={`${kind} ${name}`}
      role="region"
      className="details"
    >
      <header className="details-head">
        <div className="details-title">
          <h2>{name}</h2>
          {object && info && (
            <ActionMenu
              cluster={cluster}
              object={object}
              group={info.group}
              version={info.version}
              resource={info.resource}
              kind={kind}
              actions={descriptor.actions ?? []}
              disabled={state.state === 'deleted'}
              revisions={kind === 'Deployment' ? revisionsOf(object, childrenOf(uid, replicaSets)) : []}
            />
          )}
          <IconButton label="Close details" icon={<IconX size={16} />} onClick={onClose} />
        </div>
        <div className="details-meta">
          <span>{kind}</span>
          {namespace !== '' && <span>{namespace}</span>}
          {object && descriptor.status && <StatusBadge status={descriptor.status(object)} />}
          {tab === 'overview' && <UsageRefresh cluster={cluster} />}
        </div>
        {object && isCore && (kind === 'Pod' || kind === 'Node') && (
          <Toolbar>
            {kind === 'Pod' && <OpenShell cluster={cluster} pod={object} />}
            {kind === 'Pod' && <DebugButton cluster={cluster} pod={object} />}
            {kind === 'Node' && <NodeShellButton cluster={cluster} node={object} />}
          </Toolbar>
        )}
      </header>
      {state.state === 'deleted' && <Banner kind="warning">This object was deleted.</Banner>}
      {state.state === 'error' && <Banner kind="error">{state.message}</Banner>}
      {state.state === 'missing' && (
        <EmptyState title={`${kind} ${name} was not found.`}>
          It may have been deleted, or the link points at another namespace.
        </EmptyState>
      )}
      {state.state === 'loading' && <Loading />}
      {object && (
        <>
          <Tabs label="Details" tabs={tabs} value={tab} onChange={setTab}>
            {tab === 'overview' && (
              <div className="kl-stack">
                {isCore && kind === 'Pod' && <PodProblem pod={object} />}
                <MetricsPanel cluster={cluster} kind={kind} object={object} />
                <OverviewTab
                  cluster={cluster}
                  group={group}
                  kind={kind}
                  object={object}
                  now={now}
                  chain={chain}
                  pods={pods}
                />
              </div>
            )}
            {tab === 'yaml' && info && (
              <EditorTab
                target={{ cluster, group, version: info.version, resource: info.resource, namespace, name }}
                kind={kind}
                object={object}
                canEdit={state.state === 'found' && update.data?.[0]?.allowed === true}
              />
            )}
            {tab === 'events' && <EventsTab events={eventsFor(uid, events)} now={now} />}
            {tab === 'logs' && <LogsTab cluster={cluster} kind={kind} object={object} pods={pods} />}
            {tab === 'files' && <PodFiles cluster={cluster} pod={object} />}
            {tab === 'resources' && (
              <RelatedMap cluster={cluster} group={group} kind={kind} namespace={namespace} name={name} />
            )}
            {tab === 'related' && (
              <RelatedTab
                cluster={cluster}
                kind={kind}
                object={object}
                chain={chain}
                children={children}
                pods={pods}
              />
            )}
          </Tabs>
        </>
      )}
    </div>
  );
}
