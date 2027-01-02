import type { Job, NewJob } from './jobs';

export interface BulkTarget {
  group: string;
  version: string;
  resource: string;
  namespace: string;
  name: string;
}

interface BulkParams {
  action: string;
  targets: BulkTarget[];
  params?: unknown;
}

export const bulkName = (action: string, count: number) =>
  `${action} ${count} ${count === 1 ? 'object' : 'objects'}`;

export interface Offer {
  label: 'Retry' | 'Rollback';
  job: NewJob;
}

/** What the user can do about a job that failed, while the page still knows what was asked for. */
export function offersOf(job: Job): Offer[] {
  if (job.status !== 'failed' || job.params === undefined) return [];
  const { cluster, type, target, params } = job;
  if (type === 'bulk') {
    // Only what failed, and what it did not get to.
    const bulk = params as BulkParams;
    const failed = new Set(job.progress.failures?.map((f) => f.name));
    const targets = bulk.targets.filter(
      (t, i) => i >= job.progress.done || failed.has(t.namespace ? `${t.namespace}/${t.name}` : t.name),
    );
    return [
      {
        label: 'Retry',
        job: {
          cluster,
          type,
          target: { name: bulkName(bulk.action, targets.length) },
          params: { ...bulk, targets },
        },
      },
    ];
  }
  const offers: Offer[] = [{ label: 'Retry', job: { cluster, type, target, params } }];
  if (type === 'helm-upgrade' && target.revision !== undefined && target.namespace !== undefined)
    offers.push({
      label: 'Rollback',
      job: {
        cluster,
        type: 'helm-rollback',
        target: { name: target.name, namespace: target.namespace },
        params: { namespace: target.namespace, name: target.name, revision: target.revision },
      },
    });
  return offers;
}
