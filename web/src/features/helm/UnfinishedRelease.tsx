import { Banner } from '../../components/Banner';
import { formatAge } from '../../lib/age';
import { useNow } from '../../lib/clock';
import { isActive } from '../jobs/jobs';
import { useJobs } from '../jobs/useJobs';
import type { HelmDetail } from './api';

const UNFINISHED: Record<string, string> = {
  'pending-install': 'The install has not finished',
  'pending-upgrade': 'The upgrade has not finished',
  'pending-rollback': 'The rollback has not finished',
  uninstalling: 'The uninstall has not finished',
};

/** The last revision that worked, before the one the release is at. */
function goodRevision(d: HelmDetail): number | undefined {
  const good = d.history.filter(
    (h) => h.revision < d.revision && ['deployed', 'superseded'].includes(h.status),
  );
  return good.length > 0 ? Math.max(...good.map((h) => h.revision)) : undefined;
}

/**
 * Says what Helm wrote into the release about a change that failed or did not finish, and offers the way out of it.
 * Nothing while this tab changes the release.
 */
export function UnfinishedRelease({
  cluster,
  detail,
  allowed,
  onRollback,
  onUninstall,
}: {
  cluster: string;
  detail: HelmDetail;
  allowed: boolean;
  onRollback: (revision: number) => void;
  onUninstall: () => void;
}) {
  const now = useNow(60_000);
  const mine = useJobs().some(
    (j) =>
      isActive(j) &&
      j.cluster === cluster &&
      j.type.startsWith('helm-') &&
      j.target.name === detail.name &&
      j.target.namespace === detail.namespace,
  );
  const title = detail.status === 'failed' ? 'The last change failed' : UNFINISHED[detail.status];
  if (title === undefined || mine) return null;
  const good = detail.status === 'uninstalling' ? undefined : goodRevision(detail);
  const action =
    good !== undefined
      ? { label: `Roll back to revision ${good}`, onClick: () => onRollback(good) }
      : { label: 'Uninstall', onClick: onUninstall };
  return (
    <Banner
      kind={detail.status === 'failed' ? 'error' : 'warning'}
      title={title}
      action={allowed ? action : undefined}
    >
      {detail.status === 'failed'
        ? detail.history.find((h) => h.revision === detail.revision)?.description
        : `It started ${formatAge(detail.updated, now)} ago. It may still run: in another tab, for somebody else or with helm. If nothing runs, it was cut off.`}
    </Banner>
  );
}
