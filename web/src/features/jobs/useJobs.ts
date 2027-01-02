import { useCallback, useState } from 'react';
import { useStore } from 'zustand';
import { dockStore } from '../../state/dock';
import { useSocket } from '../../ws/context';
import type { Socket } from '../../ws/socket';
import { createJobs, isActive, type Job, type Jobs, type NewJob } from './jobs';

const bySocket = new WeakMap<Socket, Jobs>();

/** The jobs that were started over a connection. */
export function jobsOf(socket: Socket): Jobs {
  let jobs = bySocket.get(socket);
  if (!jobs) {
    jobs = createJobs(socket);
    bySocket.set(socket, jobs);
  }
  return jobs;
}

/** The jobs of this tab. */
export const useJobStore = (): Jobs => jobsOf(useSocket());

export function useJobs(): Job[] {
  return useStore(useJobStore().store, (s) => s.jobs);
}

/** How many of the jobs run and how many failed, in words; empty when neither. */
export function summary(jobs: Job[]): string {
  const running = jobs.filter(isActive).length;
  const failed = jobs.filter((j) => j.status === 'failed' || j.status === 'lost').length;
  return [running > 0 && `${running} running`, failed > 0 && `${failed} failed`].filter(Boolean).join(', ');
}

/** Starts a job and shows the jobs in the dock. `start` tells whether the server took it; if not, `error` says why. */
export function useStartJob() {
  const jobs = useJobStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const start = useCallback(
    async (job: NewJob, instead?: string): Promise<boolean> => {
      setBusy(true);
      setError(undefined);
      try {
        await jobs.start(job, instead);
        dockStore.getState().showJobs(true);
        return true;
      } catch (e) {
        setError((e as Error).message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [jobs],
  );
  return { start, busy, error, reset: () => setError(undefined) };
}
