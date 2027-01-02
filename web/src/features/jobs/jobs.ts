import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError } from '../../api/client';
import type { Socket } from '../../ws/socket';

/**
 * The actions that take a while and that this tab started: Helm changes, drains and changes of many objects. The server
 * tells how they go over the tab's connection and keeps nothing of them: what they got to is in the cluster. They go on
 * when the tab is hidden or closed.
 */
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'lost';

export interface Progress {
  done: number;
  total: number;
  text: string;
  /** What failed of the things it works through. */
  failures?: { name: string; message: string }[];
}

export interface JobTarget {
  name: string;
  namespace?: string;
  /** The revision of a Helm release before the action. */
  revision?: number;
}

export interface NewJob {
  cluster: string;
  type: string;
  target: JobTarget;
  params: unknown;
}

export interface Job extends Omit<NewJob, 'params'> {
  id: string;
  status: JobStatus;
  progress: Progress;
  message: string;
  /** Not there after the page was loaded again: they may hold secrets, so they are only in memory. */
  params?: unknown;
}

export const isActive = (j: Job) => j.status === 'queued' || j.status === 'running';
const isOver = (s: JobStatus) => s === 'succeeded' || s === 'failed';

interface JobsState {
  jobs: Job[];
}

export interface Jobs {
  store: StoreApi<JobsState>;
  /**
   * Starts a job. The promise is done when the server took it, and fails with what the server says against it. The new job
   * takes the place of `instead`, one that failed.
   */
  start(job: NewJob, instead?: string): Promise<void>;
  /** Forgets everything, when the user signs out. */
  clear(): void;
}

const KEY = 'kubelook.jobs';
/** The server closes the connection on a longer frame. This leaves room for what is around the parameters. */
export const MAX_PARAMS_BYTES = 1_000_000;
/** How long a job waits for a connection. After that it does not start, so that nothing happens when nobody expects it. */
export const CONNECT_MS = 10_000;
const LOST = 'This page lost touch with the action. The cluster shows how far it got.';
const NOTHING: Progress = { done: 0, total: 0, text: '' };

type Kept = Pick<Job, 'id' | 'cluster' | 'type' | 'target'>;

function keptIn(storage: Storage): Kept[] {
  try {
    const kept: unknown = JSON.parse(storage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? (kept as Kept[]) : [];
  } catch {
    return [];
  }
}

/** The jobs of a tab. Those that ran when the page was loaded again are found again on the server. */
export function createJobs(socket: Socket, storage: Storage = sessionStorage): Jobs {
  const store = createStore<JobsState>()(() => ({ jobs: [] }));
  const close = new Map<string, () => void>();

  const keep = () =>
    storage.setItem(
      KEY,
      JSON.stringify(
        store
          .getState()
          .jobs.filter(isActive)
          .map(({ id, cluster, type, target }): Kept => ({ id, cluster, type, target })),
      ),
    );
  const change = (id: string, patch: Partial<Job>) => {
    store.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));
    if (patch.status !== undefined && patch.status !== 'queued' && patch.status !== 'running') keep();
  };

  /** Hears of a job. Only the first request starts it: after that the tab only asks for it, so nothing is done twice. */
  const follow = (
    job: Job,
    asked: boolean,
    on: { taken?: () => void; refused?: (m: string) => void } = {},
  ) => {
    let taken = asked;
    const channel = socket.open(
      'run.open',
      () => {
        const request = asked
          ? { id: job.id, attach: true }
          : { id: job.id, cluster: job.cluster, type: job.type, params: job.params };
        asked = true;
        return request;
      },
      {
        onFrame(type, data) {
          if (type === 'state') {
            if (!taken) on.taken?.();
            taken = true;
            const state = data as Pick<Job, 'status' | 'progress' | 'message'>;
            change(job.id, state);
            if (isOver(state.status)) {
              channel.send('run.heard');
              end();
            }
          } else if (type === 'error') {
            end();
            const { code, message } = (data ?? {}) as { code?: string; message?: string };
            if (!taken && code !== 'run_lost') on.refused?.(message ?? 'Something went wrong.');
            else {
              if (!taken) on.taken?.();
              change(job.id, { status: 'lost', message: message ?? LOST });
            }
          }
        },
      },
    );
    const end = () => {
      channel.close();
      close.delete(job.id);
    };
    close.set(job.id, end);
    if (asked) return;
    setTimeout(() => {
      if (asked || !close.has(job.id)) return;
      end();
      on.refused?.('Kubelook is not connected right now. Nothing was done. Try again.');
    }, CONNECT_MS);
  };

  const found = keptIn(storage).map((k): Job => ({
    ...k,
    status: 'running',
    progress: NOTHING,
    message: '',
  }));
  store.setState({ jobs: found });
  for (const job of found) follow(job, true);

  const clear = () => {
    for (const end of [...close.values()]) end();
    store.setState({ jobs: [] });
    storage.removeItem(KEY);
  };
  socket.onSessionEnded(clear); // the next one who signs in here may be another user

  return {
    store,
    start: (wanted, instead) =>
      new Promise((resolve, reject) => {
        if (new Blob([JSON.stringify(wanted.params ?? null)]).size > MAX_PARAMS_BYTES) {
          reject(new ApiError(413, 'too_large', 'This is too much for one request: at most 1 MB.'));
          return;
        }
        const job: Job = {
          ...wanted,
          id: crypto.randomUUID(),
          status: 'queued',
          progress: NOTHING,
          message: '',
        };
        follow(job, false, {
          taken: () => {
            store.setState((s) => ({ jobs: [job, ...s.jobs.filter((j) => j.id !== instead)] }));
            keep();
            resolve();
          },
          refused: (message) => reject(new ApiError(400, 'refused', message)),
        });
      }),
    clear,
  };
}
