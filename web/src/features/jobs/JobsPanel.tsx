import { ErrorText } from '../../components/ErrorText';
import type { Job } from './jobs';
import { JobRow } from './JobRow';
import { useJobs, useStartJob } from './useJobs';

/** Jobs and what the user can do about those that failed. */
export function JobList({ jobs, label, className }: { jobs: Job[]; label: string; className?: string }) {
  const { start, busy, error } = useStartJob();
  if (jobs.length === 0) return null;
  return (
    <section className={className} aria-label={label}>
      <ul className="kl-rows">
        {jobs.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            busy={busy}
            onOffer={(from, offer) => void start(offer.job, from.id)}
          />
        ))}
      </ul>
      <ErrorText message={error} />
    </section>
  );
}

/** The jobs of this tab, shown above the dock tabs so they are visible whichever tab is active. Nothing without jobs. */
export function JobsPanel() {
  return <JobList jobs={useJobs()} label="Jobs" className="jobs" />;
}
