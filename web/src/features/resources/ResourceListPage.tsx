import { Popover } from '@mantine/core';
import { IconFilterOff, IconFilterStar, IconLock, IconPlus } from '@tabler/icons-react';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/Page';
import { RowActions } from '../actions/RowActions';
import type { TabId } from '../details/DetailsDrawer';
import { Loading } from '../../components/Loading';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { findResource, useDiscovery } from '../../api/discovery';
import type { K8sObject } from '../../state/live';
import { useApi } from '../../api/context';
import { usePaths, wholeObjects } from '../../api/objects';
import { useOpenCluster } from '../../api/open';
import { useSettings } from '../../api/settings';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Table } from '../../components/Table';
import { BulkBar } from '../actions/BulkBar';
import { ExportMenu } from '../export/ExportMenu';
import { applyPreset, presetKey } from '../settings/columnPreset';
import { DownloadMenu } from '../filter/DownloadMenu';
import { FilterBar } from '../filter/FilterBar';
import { SavedFilters } from '../filter/SavedFilters';
import { useFilterFields } from '../filter/useFilterFields';
import { useFilter } from '../filter/useFilter';
import { CreateFromYaml } from '../editor/CreateFromYaml';
import { listFields } from '../../kinds/columns';
import { crdDescriptor } from '../../kinds/generic';
import { getKind, isKnownKind } from '../../kinds/registry';
import { isBuiltInGroup, kindTemplate } from '../crds/customKinds';
import { useCrdQuery } from '../crds/useCrd';
import { useNow } from '../../lib/clock';
import { usePopup } from '../../lib/usePopup';
import { getString } from '../../lib/path';
import { resourcePath } from '../../lib/paths';
import { keepNamespaces, subscriptionPlan } from '../../lib/namespaces';
import { useLiveMany } from '../../state/useLiveMany';
import { metricsColumns } from '../metrics/columns';
import { UsageRefresh } from '../metrics/UsageRefresh';
import { useNodeMetrics, usePodMetrics } from '../metrics/useMetrics';
import { NoAccessPage } from '../shell/NoAccessPage';
import { ApiError } from '../../api/client';

const MINUTE = 60_000;

/** The live list of one kind of an open cluster. */
export function ResourceListPage({ cluster, group, kind }: { cluster: string; group: string; kind: string }) {
  const opened = useOpenCluster(cluster);
  const discovery = useDiscovery(cluster, opened.status === 'open');
  const resource = discovery.data ? findResource(discovery.data, group, kind) : undefined;
  const { settings, update, loaded } = useSettings();
  const savedNamespaces = settings?.namespaceFilters[cluster];
  const plan = useMemo(() => subscriptionPlan(savedNamespaces ?? []), [savedNamespaces]);
  const namespaced = resource?.namespaced ?? false;
  const now = useNow(MINUTE);
  const isCustom = resource !== undefined && !isBuiltInGroup(resource.group) && !isKnownKind(group, kind);
  const crd = useCrdQuery(cluster, resource?.group ?? '', resource?.resource ?? '', isCustom);
  const descriptor =
    isCustom && resource
      ? crdDescriptor(crd.data, resource.version, {
          group: resource.group,
          kind: resource.kind,
          resource: resource.resource,
          namespaced: resource.namespaced,
        })
      : getKind(group, kind);
  const [params] = useSearchParams();
  // a link from the overview can open the list with a filter
  const [query, setQuery] = useState(params.get('filter') ?? '');
  const wanted = useFilterFields(query, descriptor, listFields(descriptor));
  const live = useLiveMany(
    // the columns of a custom kind are in its CRD
    resource && loaded && !(isCustom && crd.isLoading)
      ? plan.namespaces.map((namespace) => ({
          cluster,
          group,
          version: resource.version,
          resource: resource.resource,
          namespace: resource.namespaced ? namespace : '',
          fields: wanted.fields,
        }))
      : undefined,
  );
  // kept as it is while nothing changed: a new array on every render would make the table report its rows again and again
  const items = useMemo(
    () => keepNamespaces(live.items, namespaced ? plan.clientFilter : undefined),
    [live.items, namespaced, plan],
  );
  const loading = live.status === 'loading' || !wanted.ready;
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const savedFilters = usePopup();
  const [selected, setSelected] = useState<string[]>([]);
  const isPods = descriptor.group === '' && descriptor.kind === 'Pod';
  const isNodes = descriptor.group === '' && descriptor.kind === 'Node';
  const podUsage = usePodMetrics(cluster, plan.namespaces, isPods && loaded && opened.status === 'open');
  const nodeUsage = useNodeMetrics(cluster, isNodes && opened.status === 'open');
  const usage = isPods ? podUsage : nodeUsage;
  // CPU and memory columns appear when the cluster serves metrics
  const withUsage =
    (isPods || isNodes) && usage.available
      ? [...descriptor.columns, ...metricsColumns(usage.byKey, isPods ? 'pod' : 'node')]
      : descriptor.columns;
  const columns = applyPreset(
    withUsage,
    settings?.columnPresets[presetKey(descriptor.group, descriptor.kind)],
  );
  const [shown, setShown] = useState<K8sObject[]>([]);
  const [filtering, setFiltering] = useState(false);
  const address = { cluster, group, version: resource?.version ?? '', resource: resource?.resource ?? '' };
  const spaces = namespaced ? plan.namespaces : [''];
  const paths = usePaths(address, descriptor.kind, spaces[0] ?? '', filtering && resource !== undefined);
  const api = useApi();
  const whole = (rows: K8sObject[]) => wholeObjects(api, address, spaces, rows);
  const filtered = useFilter(items, query, { group: descriptor.group, kind: descriptor.kind }, now);

  const open = (o: K8sObject, tab?: TabId) =>
    void navigate(
      resourcePath({
        cluster,
        namespace: getString(o, 'metadata.namespace'),
        group,
        kind,
        name: getString(o, 'metadata.name'),
      }),
      { state: { tab } },
    );

  if (opened.status === 'error') {
    if (opened.error instanceof ApiError && opened.error.code === 'forbidden')
      return <NoAccessPage reason="forbidden" />;
    return <Banner kind="error">{opened.error.message}</Banner>;
  }
  if (opened.status === 'opening') return <Loading label="Opening the cluster…" lines={8} />;
  if (discovery.isError) return <Banner kind="error">{discovery.error.message}</Banner>;
  if (!discovery.data) return <Loading />;
  if (!resource) return <EmptyState title={`This cluster does not serve ${kind}.`} />;

  if (live.status === 'error') {
    if (live.error?.code === 'forbidden')
      return (
        <EmptyState
          title={`You don't have permission to list ${descriptor.title}.`}
          icon={<IconLock size={24} stroke={1.5} />}
        />
      );
    return <Banner kind="error">{live.error?.message ?? 'Something went wrong.'}</Banner>;
  }

  const keyOf = (o: K8sObject) =>
    getString(o, 'metadata.uid') || `${getString(o, 'metadata.namespace')}/${getString(o, 'metadata.name')}`;
  const chosen = new Set(selected);
  const selectedObjects = filtered.rows.filter((o) => chosen.has(keyOf(o)));

  return (
    <div className="kl-list-page">
      <PageHeader
        title={descriptor.title}
        count={loading ? undefined : filtered.rows.length}
        note={descriptor.note}
      >
        {(isPods || isNodes) && <UsageRefresh cluster={cluster} />}
        <ExportMenu
          cluster={cluster}
          kind={resource.resource}
          columns={columns}
          rows={shown}
          whole={whole}
          now={now}
        />
        <DownloadMenu
          cluster={cluster}
          kind={descriptor.kind}
          resource={descriptor.group === '' ? resource.resource : `${resource.resource}.${descriptor.group}`}
          namespace={descriptor.namespaced ? '' : null}
          objects={filtered.rows}
          whole={whole}
          filter={filtered.filter}
        />
        <Button
          kind="primary"
          icon={creating ? undefined : <IconPlus size={14} />}
          onClick={() => setCreating(!creating)}
        >
          {creating ? 'Close' : 'Create from YAML'}
        </Button>
      </PageHeader>
      {creating && (
        <CreateFromYaml
          onCreated={() => setCreating(false)}
          cluster={cluster}
          initialText={isCustom && resource ? kindTemplate(resource) : undefined}
        />
      )}
      {live.status === 'paused' && (
        <Banner kind="info">Live updates paused. They resume when this tab is visible.</Banner>
      )}
      {!creating && (
        <Table
          label={descriptor.title}
          columns={columns}
          rows={filtered.rows}
          getKey={keyOf}
          now={now}
          statusOf={descriptor.status}
          onOpen={open}
          onSelectionChange={setSelected}
          onShownChange={setShown}
          loading={loading}
          tools={
            <>
              <FilterBar
                kind={{ group: descriptor.group, kind: descriptor.kind }}
                paths={paths}
                onUse={() => setFiltering(true)}
                value={query}
                onChange={setQuery}
              />
              <Popover {...savedFilters} position="bottom-end" width={340} shadow="md" trapFocus>
                <Popover.Target>
                  <Button
                    icon={<IconFilterStar size={14} />}
                    onClick={() => savedFilters.onChange(!savedFilters.opened)}
                  >
                    Saved filters
                  </Button>
                </Popover.Target>
                <Popover.Dropdown aria-label="Saved filters">
                  <SavedFilters
                    kind={descriptor.kind}
                    sets={settings?.filterSets ?? []}
                    query={query}
                    onLoad={setQuery}
                    onSave={(set) => void update((s) => ({ ...s, filterSets: [...s.filterSets, set] }))}
                    onRename={(from, to) =>
                      void update((s) => ({
                        ...s,
                        filterSets: s.filterSets.map((f) =>
                          f.kind === descriptor.kind && f.name === from ? { ...f, name: to } : f,
                        ),
                      }))
                    }
                    onDelete={(name) =>
                      void update((s) => ({
                        ...s,
                        filterSets: s.filterSets.filter(
                          (f) => !(f.kind === descriptor.kind && f.name === name),
                        ),
                      }))
                    }
                  />
                </Popover.Dropdown>
              </Popover>
            </>
          }
          rowActions={(o) => (
            <RowActions
              cluster={cluster}
              object={o}
              group={resource.group}
              version={resource.version}
              resource={resource.resource}
              kind={descriptor.kind}
              actions={descriptor.actions ?? []}
              onEdit={() => open(o, 'yaml')}
            />
          )}
          empty={
            query.trim() !== '' && items.length > 0 ? (
              <EmptyState
                title="Nothing matches the filter"
                icon={<IconFilterOff size={24} stroke={1.5} />}
                actions={[{ label: 'Show everything', onClick: () => setQuery('') }]}
              />
            ) : (
              <EmptyState title={`No ${descriptor.title}`}>
                {namespaced && (savedNamespaces?.length ?? 0) > 0
                  ? `There are none in ${savedNamespaces?.join(', ')}. The namespace filter is in the top bar.`
                  : 'There are none in this cluster. New ones appear here by themselves.'}
              </EmptyState>
            )
          }
        />
      )}
      <BulkBar
        cluster={cluster}
        group={group === 'core' ? '' : group}
        version={resource.version}
        resource={resource.resource}
        kind={descriptor.kind}
        objects={selectedObjects}
      />
    </div>
  );
}
