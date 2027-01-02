import { act, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import type { Job } from '../features/jobs/jobs';
import { FakeWebSocket } from './FakeWebSocket';
import { makeSocket } from './socket';

export interface RunRequest {
  id: string;
  attach?: boolean;
  cluster?: string;
  type?: string;
  params?: unknown;
}

/** Plays the server of the jobs: give `socket` to `renderApp` or to `createJobs`. */
export function jobServer() {
  sessionStorage.clear();
  const socket = makeSocket();
  /** What the page asked for, in order. */
  const asked = (): (RunRequest & { ch: number })[] => {
    const ws = FakeWebSocket.instances.at(-1);
    if (ws?.readyState === 0) ws.serverOpen();
    return (ws?.frames ?? [])
      .filter((f) => f.op === 'run.open')
      .map((f) => ({ ch: f.ch, ...(f.d as RunRequest) }));
  };
  const send = (t: string, d: unknown, ch = asked().at(-1)?.ch ?? 0) =>
    act(() => FakeWebSocket.last.serverSend({ ch, t, d }));
  return {
    socket,
    asked,
    /** Waits until the page asked `count` times, and returns the last request. */
    async request(count = 1): Promise<RunRequest & { ch: number }> {
      await waitFor(() => expect(asked()).toHaveLength(count));
      return asked().at(-1) as RunRequest & { ch: number };
    },
    /** Tells the page how the job goes, the last one unless a channel is given. */
    tell(state: Partial<Pick<Job, 'status' | 'progress' | 'message'>>, ch?: number) {
      send(
        'state',
        { status: 'running', progress: { done: 0, total: 0, text: '' }, message: '', ...state },
        ch,
      );
    },
    refuse(message: string, code = 'invalid') {
      send('error', { code, message });
    },
  };
}

export type JobServer = ReturnType<typeof jobServer>;
