import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import { clusterPath } from '../../lib/paths';
import { useQueryClient } from '@tanstack/react-query';
import { Route, Routes, useParams } from 'react-router';
import { IconPlugConnectedX } from '@tabler/icons-react';
import { errorText } from '../credentials/errors';
import { ApiError } from '../../api/client';
import { useDiscovery } from '../../api/discovery';
import { useClusterApi } from '../../api/useClusterApi';
import { useOpenCluster } from '../../api/open';
import { Banner } from '../../components/Banner';
import { ChooseRole, useUndecided } from './Roles';
import { useClusters } from './useClusters';
import { NoAccessPage } from '../shell/NoAccessPage';
import { PodFilesPage } from '../files/PodFilesPage';
import { WhoCanPage } from '../rbac/WhoCanPage';
import { OverviewPage } from '../overview/OverviewPage';
import { FluxPage } from '../flux/FluxPage';
import { ResourceMapPage } from '../resourcemap/ResourceMapPage';
import { ReleasesPage } from '../helm/ReleasesPage';
import { ModulePage } from '../modules/ModulePage';
import { ResourceListPage } from '../resources/ResourceListPage';

function ListRoute({ cluster }: { cluster: string }) {
  const { group = 'core', kind = 'Pod' } = useParams();
  return <ResourceListPage cluster={cluster} group={group} kind={kind} />;
}

/** The pages of one cluster: the Pods list by default, any other kind by `/c/<cluster>/<group>/<kind>`. */
export function ClusterPage() {
  const { cluster = '' } = useParams();
  const clusters = useClusters();
  const queries = useQueryClient();
  const known = !clusters.data || clusters.data.some((s) => s.clusters.some((c) => c.id === cluster));
  // Every page of the cluster needs it open: this is the one place that opens it.
  const undecided = useUndecided(cluster);
  const opened = useOpenCluster(cluster, known && !undecided);
  // Without what the cluster serves no page can show anything, and an empty page would look like an empty cluster.
  const discovery = useDiscovery(cluster, opened.status === 'open');
  useClusterApi(cluster, opened.status === 'open');
  // A link to a cluster that is not in the session (a kubeconfig that was never uploaded, or one that is gone).
  if (clusters.data && !clusters.data.some((s) => s.clusters.some((c) => c.id === cluster))) {
    return <NoAccessPage reason="unknown" />;
  }
  if (undecided) return <ChooseRole cluster={undecided} />;
  if (opened.status === 'error') {
    const entry = clusters.data?.flatMap((s) => s.clusters).find((c) => c.id === cluster);
    // The role may be the reason, so another one can be tried.
    if (entry && (entry.roles?.length ?? 0) > 1)
      return (
        <>
          <Banner kind="error" title={`${entry.name} did not open`}>
            {opened.error.message}
          </Banner>
          <ChooseRole cluster={entry} />
        </>
      );
    if (opened.error instanceof ApiError && opened.error.code === 'forbidden')
      return <NoAccessPage reason="forbidden" />;
    return (
      <Banner
        kind="error"
        action={{
          label: 'Try again',
          onClick: () => void queries.resetQueries({ queryKey: ['open', cluster] }),
        }}
      >
        {opened.error.message}
      </Banner>
    );
  }
  if (opened.status === 'opening') return <Loading label="Opening the cluster…" lines={8} />;
  if (discovery.isError && !discovery.data)
    return (
      <EmptyState
        title="No connection to the cluster"
        icon={<IconPlugConnectedX size={24} stroke={1.5} />}
        actions={[
          { label: 'Try again', primary: true, onClick: () => void discovery.refetch() },
          { label: 'All clusters', to: '/' },
        ]}
      >
        {errorText(discovery.error)}
      </EmptyState>
    );
  if (discovery.isPending) return <Loading label="Opening the cluster…" lines={8} />;
  return (
    <Routes>
      {/* Absolute: a relative link would encode the already encoded ID a second time. */}
      <Route index element={<OverviewPage cluster={cluster} />} />
      <Route path="pod-files" element={<PodFilesPage cluster={cluster} />} />
      <Route path="modules/:name" element={<ModulePage cluster={cluster} />} />
      <Route path="resource-map" element={<ResourceMapPage cluster={cluster} />} />
      <Route path="flux" element={<FluxPage cluster={cluster} />} />
      <Route path="helm" element={<ReleasesPage cluster={cluster} />} />
      <Route path="who-can" element={<WhoCanPage cluster={cluster} />} />
      <Route path=":group/:kind" element={<ListRoute cluster={cluster} />} />
      {/* The details drawer is its own route in the layout; the list stays behind it. */}
      <Route path=":group/:kind/:name" element={<ListRoute cluster={cluster} />} />
      <Route path="ns/:namespace/:group/:kind/:name" element={<ListRoute cluster={cluster} />} />
      <Route
        path="*"
        element={
          <EmptyState
            title="Page not found"
            actions={[{ label: 'Cluster overview', to: clusterPath(cluster) }]}
          />
        }
      />
    </Routes>
  );
}
