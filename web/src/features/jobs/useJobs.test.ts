import { expect, test } from 'vitest';
import { summary, type Job, type JobStatus } from './useJobs';

const jobs = (...statuses: JobStatus[]) => statuses.map((status) => ({ status }) as Job);

test('counts the jobs that run and those that failed', () => {
  expect(summary(jobs('queued', 'running', 'failed', 'interrupted', 'succeeded'))).toBe(
    '2 running, 2 failed',
  );
  expect(summary(jobs('running'))).toBe('1 running');
});

test('says nothing when every job is done', () => {
  expect(summary(jobs('succeeded'))).toBe('');
  expect(summary([])).toBe('');
});
