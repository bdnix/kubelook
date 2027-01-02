import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/Page';
import { clusterPath } from '../../lib/paths';
import { Loading } from '../../components/Loading';
import { useEffect, useMemo } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useMe, type Me } from '../../api/me';
import { useSettings } from '../../api/settings';
import { themeStore } from '../../state/theme';
import { IconRefresh } from '@tabler/icons-react';
import { Button } from '../../components/Button';
import { Banner } from '../../components/Banner';
import { SignInPage } from '../auth/SignInPage';
import { useKubeconfigChanges } from '../clusters/useKubeconfigChanges';
import { ClusterPage } from '../clusters/ClusterPage';
import { useNotYet } from '../clusters/Roles';
import { ClusterRail } from '../clusters/ClusterRail';
import { ClusterList } from '../clusters/ClusterList';
import { clusterRows } from '../clusters/clusterRows';
import { useClusters, useRefreshClusters, type Source } from '../clusters/useClusters';
import { SmallScreenBanner } from '../../components/SmallScreenBanner';
import { DockPage } from '../dock/DockPage';
import { HotkeyHost } from './HotkeyHost';
import { Dock } from '../dock/Dock';
import { SettingsPage } from '../settings/SettingsPage';
import { JobsPanel } from '../jobs/JobsPanel';
import { summary, useJobs } from '../jobs/useJobs';
import { useDock } from '../../state/dock';
import { currentPage } from './currentPage';
import { DrawerRoute } from '../details/DrawerRoute';
import { AddCredentials } from '../credentials/AddCredentials';
import { VaultStoreContext } from '../credentials/context';
import { useRestore, type RestoreState } from '../credentials/useRestore';
import { openVaultStore } from '../credentials/vaultStore';
import { Banners } from './Banners';
import { useConnection } from './useConnection';
import { Layout } from './Layout';
import { TopBar } from './TopBar';
import { ResourceSidebar } from './Sidebar';

function Home({
  me,
  restore,
  hasClusters,
  sources,
}: {
  me: Me;
  restore: RestoreState;
  hasClusters: boolean | undefined;
  sources: Source[];
}) {
  // React Router gives the first address of a visit the key "default"; a click inside the app has its own.
  const arrived = useLocation().key === 'default';
  if (restore.state === 'restoring' || hasClusters === undefined) return <Loading />;
  // Signing in with one cluster lands on it (D4); the logo and the breadcrumb still lead here.
  const all = clusterRows(sources, []);
  const only = all.length === 1 ? all[0] : undefined;
  if (only && arrived && !only.vaultDown) return <Navigate to={clusterPath(only.cluster.id)} replace />;
  if (!hasClusters) {
    return (
      <>
        <PageHeader
          title="Add your credentials"
          note={
            me.local
              ? `Kubelook found no kubeconfig in ${me.local.kubeconfigs}. Put one there and its clusters show up here, or add a Vault token.`
              : 'They show your clusters. They are used for this session; this browser can keep a copy that only the server can open.'
          }
        />
        <AddCredentials kubeconfig={me.features.kubeconfig} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="Choose a cluster">
        {sources.some((s) => s.type === 'vault') && <RefreshClusters />}
      </PageHeader>
      <ClusterList sources={sources} favourites={me.settings.favouriteClusters ?? []} />
    </>
  );
}

/** Clusters that were added to a Vault since the sign-in show up when the user asks for them. */
function RefreshClusters() {
  const refresh = useRefreshClusters();
  return (
    <Button icon={<IconRefresh size={14} />} disabled={refresh.isPending} onClick={() => refresh.mutate()}>
      Refresh
    </Button>
  );
}

function clusterName(sources: Source[] | undefined, id: string | undefined): string | undefined {
  return sources?.flatMap((s) => s.clusters).find((c) => c.id === id)?.name ?? id;
}

function NotFound() {
  return <EmptyState title="Page not found" actions={[{ label: 'All clusters', to: '/' }]} />;
}

/** The signed-in app: restores saved credentials, then shows the cluster rail, banners and pages. */
function SignedIn({ me }: { me: Me }) {
  useConnection();
  const restore = useRestore();
  const clusters = useClusters();
  useKubeconfigChanges(me.local !== undefined);
  const { update } = useSettings();
  // The theme the user saved on the server follows them to this browser.
  const savedTheme = me.settings.theme;
  useEffect(() => {
    if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system')
      themeStore.getState().setTheme(savedTheme);
  }, [savedTheme]);
  const toggleFavourite = (id: string, on: boolean) =>
    void update((s) => ({
      ...s,
      favouriteClusters: on
        ? [...s.favouriteClusters.filter((f) => f !== id), id]
        : s.favouriteClusters.filter((f) => f !== id),
    }));
  const sources = clusters.data;
  // A failed list reads as "no clusters": the user can still add credentials.
  const hasClusters = clusters.isPending ? undefined : (sources?.length ?? 0) > 0;
  const page = currentPage(useLocation().pathname);
  const name = clusterName(sources, page.cluster);
  useEffect(() => {
    document.title = [page.object, page.title, name, 'Kubelook'].filter((p) => p !== undefined).join(' · ');
  }, [page.object, page.title, name]);
  // Reading anything of the cluster would open it with the default role.
  const waiting = useNotYet(page.cluster);
  const hasTabs = useDock().tabs.length > 0;
  const jobs = useJobs().data ?? [];
  const hasJobs = jobs.length > 0;
  return (
    <Layout
      header={<TopBar user={me.user} local={me.local !== undefined} />}
      clusterRail={
        <ClusterRail
          sources={sources ?? []}
          favourites={me.settings.favouriteClusters ?? []}
          onToggleFavourite={toggleFavourite}
        />
      }
      resourceNav={page.cluster !== undefined && !waiting && <ResourceSidebar cluster={page.cluster} />}
      banners={
        <>
          <SmallScreenBanner />
          <Banners
            maintenanceBanner={me.maintenanceBanner}
            sources={sources}
            vaultWarningSeconds={me.limits.vaultExpiryWarningSeconds}
            sessionExpiresAt={me.sessionExpiresAt}
            sessionIdleSeconds={me.limits.sessionIdleSeconds}
            notices={restore.notices}
          />
        </>
      }
      drawer={
        page.object !== undefined &&
        !waiting && (
          <Routes>
            <Route path="/c/:cluster/ns/:namespace/:group/:kind/:name" element={<DrawerRoute />} />
            <Route path="/c/:cluster/:group/:kind/:name" element={<DrawerRoute />} />
          </Routes>
        )
      }
      dock={
        (hasTabs || hasJobs) && (
          <Dock
            liveBufferLines={me.limits.logsLiveBufferLines}
            jobs={hasJobs ? <JobsPanel /> : undefined}
            jobsSummary={summary(jobs)}
          />
        )
      }
    >
      <HotkeyHost />
      <Routes>
        <Route
          path="/"
          element={<Home me={me} restore={restore} hasClusters={hasClusters} sources={sources ?? []} />}
        />
        <Route path="/settings" element={<SettingsPage me={me} />} />
        <Route path="/c/:cluster/*" element={<ClusterPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}

/** Everything behind sign-in: the layout and its routes. */
export function AppRoutes() {
  const me = useMe();
  const userId = me.state === 'signedIn' ? me.me.user.id : undefined;
  const store = useMemo(() => (userId === undefined ? null : openVaultStore(userId)), [userId]);
  switch (me.state) {
    case 'loading':
      return <Loading />;
    case 'signedOut':
      return <SignInPage />;
    case 'error':
      return <Banner kind="error">Could not reach the server.</Banner>;
    case 'signedIn':
      return (
        <VaultStoreContext.Provider value={store}>
          <Routes>
            <Route path="/dock" element={<DockPage />} />
            <Route path="*" element={<SignedIn me={me.me} />} />
          </Routes>
        </VaultStoreContext.Provider>
      );
  }
}
