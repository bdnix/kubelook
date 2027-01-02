import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWebSocket } from '../../test/FakeWebSocket';
import { jobServer } from '../../test/jobs';
import { CONNECT_MS, createJobs, MAX_PARAMS_BYTES, type Job, type JobStatus, type NewJob } from './jobs';
import { jobsOf, summary } from './useJobs';

const drain: NewJob = { cluster: 'c', type: 'drain', target: { name: 'n1' }, params: { node: 'n1' } };
const jobs = (...statuses: JobStatus[]) => statuses.map((status) => ({ status }) as Job);

describe('summary', () => {
  it('counts the jobs that run and those that failed', () => {
    expect(summary(jobs('queued', 'running', 'failed', 'lost', 'succeeded'))).toBe('2 running, 2 failed');
    expect(summary(jobs('running'))).toBe('1 running');
  });

  it('says nothing when every job is done', () => {
    expect(summary(jobs('succeeded'))).toBe('');
    expect(summary([])).toBe('');
  });
});

describe('createJobs', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const server = jobServer();
    const page = createJobs(server.socket);
    return { server, page, job: () => page.store.getState().jobs[0] as Job };
  }

  it('starts a job, hears how it goes, and tells the server that it knows the end', async () => {
    const { server, page, job } = setup();
    const started = page.start(drain);
    expect(server.asked()).toEqual([
      { ch: 1, id: expect.any(String) as string, cluster: 'c', type: 'drain', params: { node: 'n1' } },
    ]);
    expect(page.store.getState().jobs).toEqual([]);
    server.tell({ status: 'queued' });
    await started;
    expect(job()).toMatchObject({ status: 'queued', target: { name: 'n1' } });

    server.tell({ progress: { done: 1, total: 2, text: 'Evicted 1 of 2 pods' } });
    expect(job().progress.done).toBe(1);
    expect(sessionStorage.getItem('kubelook.jobs')).toContain('"n1"');
    server.tell({ status: 'failed', message: 'It is stuck.' });
    expect(job()).toMatchObject({ status: 'failed', message: 'It is stuck.' });
    expect(FakeWebSocket.last.frames.slice(-2).map((f) => f.op)).toEqual(['run.heard', 'run.close']);
    expect(sessionStorage.getItem('kubelook.jobs')).toBe('[]');
  });

  it('asks nothing while a job runs', async () => {
    const { server, page } = setup();
    const started = page.start(drain);
    server.asked();
    server.tell({});
    await started;
    const before = FakeWebSocket.last.sent.length;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(FakeWebSocket.last.sent).toHaveLength(before);
  });

  it('finds a job again after the connection was lost, and never starts it twice', async () => {
    const { server, page, job } = setup();
    const started = page.start(drain);
    const id = server.asked()[0]?.id;
    FakeWebSocket.last.serverClose(1006); // before the answer came
    server.socket.connect();
    expect(server.asked()).toEqual([{ ch: 1, id, attach: true }]);
    server.tell({ status: 'succeeded' });
    await started;
    expect(job().status).toBe('succeeded');
  });

  it('says so when no server knows the job any more', async () => {
    const { server, page, job } = setup();
    const started = page.start(drain);
    server.asked();
    FakeWebSocket.last.serverClose(1006);
    server.socket.connect();
    server.refuse('This page lost touch with the action.', 'run_lost');
    await started; // it may have run, so it is not "nothing was done"
    expect(job()).toMatchObject({ status: 'lost', message: 'This page lost touch with the action.' });
  });

  it('fails with what the server says against it', async () => {
    const { server, page } = setup();
    const started = page.start(drain);
    server.asked();
    server.refuse('There is no such node.');
    await expect(started).rejects.toThrow('There is no such node.');
    expect(page.store.getState().jobs).toEqual([]);
  });

  it('does not start later when there is no connection now', async () => {
    const { server, page } = setup();
    const started = page.start(drain);
    const refused = expect(started).rejects.toThrow(/Nothing was done/);
    await vi.advanceTimersByTimeAsync(CONNECT_MS);
    await refused;
    expect(server.asked()).toEqual([]);
  });

  it('waits for a slow answer once the server has the request', async () => {
    const { server, page } = setup();
    const started = page.start(drain);
    server.asked();
    await vi.advanceTimersByTimeAsync(CONNECT_MS * 3);
    server.tell({});
    await started;
  });

  it('refuses more than fits into a request', async () => {
    const { server, page } = setup();
    await expect(page.start({ ...drain, params: 'x'.repeat(MAX_PARAMS_BYTES) })).rejects.toThrow(
      /at most 1 MB/,
    );
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(server.asked()).toEqual([]);
  });

  it('finds the jobs that ran when the page was loaded again, without their parameters', async () => {
    const { server, page } = setup();
    const started = page.start(drain);
    const id = server.asked()[0]?.id;
    server.tell({});
    await started;
    expect(sessionStorage.getItem('kubelook.jobs')).not.toContain('params');

    const kept = sessionStorage.getItem('kubelook.jobs') ?? '';
    const after = jobServer();
    sessionStorage.setItem('kubelook.jobs', kept);
    const reloaded = createJobs(after.socket);
    expect(after.asked()).toEqual([{ ch: 1, id, attach: true }]);
    after.refuse('Gone.', 'run_lost');
    expect(reloaded.store.getState().jobs).toMatchObject([{ id, status: 'lost', target: { name: 'n1' } }]);
  });

  it.each(['nonsense', '{}'])('ignores what it cannot read: %s', (kept) => {
    const server = jobServer();
    sessionStorage.setItem('kubelook.jobs', kept);
    expect(createJobs(server.socket).store.getState().jobs).toEqual([]);
  });

  it('forgets everything when the session ends', async () => {
    const { server, page } = setup();
    const started = page.start(drain);
    server.asked();
    server.tell({});
    await started;
    FakeWebSocket.last.serverClose(4401);
    expect(page.store.getState().jobs).toEqual([]);
    expect(sessionStorage.getItem('kubelook.jobs')).toBeNull();
  });

  it('there is one list for a connection', () => {
    const { socket } = jobServer();
    expect(jobsOf(socket)).toBe(jobsOf(socket));
  });
});
