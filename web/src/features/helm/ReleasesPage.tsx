import { EmptyState } from '../../components/EmptyState';
import { Loading } from '../../components/Loading';
import { StatusBadge } from '../../components/StatusBadge';
import { releaseSeverity } from './status';
import { IconPackage, IconPlus } from '@tabler/icons-react';
import { DataTable, PageHeader } from '../../components/Page';
import { useState } from 'react';
import { useFeatures } from '../../api/me';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { formatAge } from '../../lib/age';
import { useNow } from '../../lib/clock';
import { JobRow } from '../jobs/JobRow';
import { useJobs, useRetryJob, type Job } from '../jobs/useJobs';
import { useHelmJob, useReleases } from './api';
import { InstallDialog } from './InstallDialog';
import { ReleaseDetails } from './ReleaseDetails';
import { RepositoriesPanel } from './RepositoriesPanel';

const MINUTE = 60_000;
const COLUMNS = ['Name', 'Namespace', 'Status', 'Chart', 'App version', 'Revision', 'Updated'];

/** The progress rows of the Helm jobs, with the buttons a job offers. */
function HelmJobs({ cluster }: { cluster: string }) {
  const jobs = useJobs();
  const retry = useRetryJob();
  const start = useHelmJob(cluster);
  const list = (jobs.data ?? []).filter((j) => j.type.startsWith('helm-') && j.cluster === cluster);
  if (list.length === 0) return null;
  const offer = (job: Job, what: string) => {
    const t = job.target as { name: string; namespace: string; startRevision: number };
    if (what === 'retry') retry.mutate(job.id);
    else if (what === 'rollback')
      void start.start({
        action: 'rollback',
        namespace: t.namespace,
        name: t.name,
        revision: t.startRevision,
      });
    else if (what === 'uninstall')
      void start.start({ action: 'uninstall', namespace: t.namespace, name: t.name });
  };
  return (
    <section aria-label="Helm jobs">
      <ul className="kl-rows">
        {list.map((j) => (
          <JobRow key={j.id} job={j} busy={retry.isPending || start.busy} onOffer={offer} />
        ))}
      </ul>
    </section>
  );
}

/** The Helm releases of a cluster, kept up to date when the user may watch them. */
export function ReleasesPage({ cluster }: { cluster: string }) {
  const releases = useReleases(cluster);
  const features = useFeatures();
  const now = useNow(MINUTE);
  const [selected, setSelected] = useState<{ namespace: string; name: string }>();
  const [installing, setInstalling] = useState(false);
  const helmVersion = features?.helmVersion ?? 4;
  return (
    <>
      <PageHeader
        title="Helm"
        count={releases.data?.length}
        note={`This console uses Helm ${helmVersion}. Releases made by Helm 3 can be managed here too.`}
      >
        <Button kind="primary" icon={<IconPlus size={14} />} onClick={() => setInstalling(true)}>
          Install a chart
        </Button>
      </PageHeader>
      <div className="kl-stack">
        {installing && <InstallDialog cluster={cluster} onClose={() => setInstalling(false)} />}
        <HelmJobs cluster={cluster} />
        {!releases.live && releases.data && (
          <Banner kind="info" action={{ label: 'Read again', onClick: () => void releases.refetch() }}>
            You may not watch Helm's Secrets in this cluster, so this list does not change by itself.
          </Banner>
        )}
        {releases.isError && <Banner kind="error">{releases.error.message}</Banner>}
        {releases.isPending && <Loading lines={6} />}
        {releases.data && releases.data.length === 0 && (
          <EmptyState title="There are no Helm releases in this cluster." icon={<IconPackage size={24} />}>
            Install a chart from a repository or an OCI registry to see it here.
          </EmptyState>
        )}
        {releases.data && releases.data.length > 0 && (
          <DataTable label="Releases">
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {releases.data.map((r) => (
                <tr key={`${r.namespace}/${r.name}`}>
                  <td>
                    <button
                      type="button"
                      className="kl-link"
                      onClick={() => setSelected({ namespace: r.namespace, name: r.name })}
                    >
                      {r.name}
                    </button>
                  </td>
                  <td>{r.namespace}</td>
                  <td>
                    <StatusBadge status={{ text: r.status, severity: releaseSeverity(r.status) }} />
                  </td>
                  <td>{`${r.chart} ${r.chartVersion}`}</td>
                  <td>{r.appVersion}</td>
                  <td>{r.revision}</td>
                  <td>{formatAge(r.updated, now)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
        {selected && (
          <ReleaseDetails
            key={`${selected.namespace}/${selected.name}`}
            cluster={cluster}
            namespace={selected.namespace}
            name={selected.name}
            onClose={() => setSelected(undefined)}
          />
        )}
        <RepositoriesPanel cluster={cluster} />
      </div>
    </>
  );
}
