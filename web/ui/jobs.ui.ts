import { expect, test } from '@playwright/test';
import { cluster, pod, setup } from './fixtures';
import { installGuard } from './guard';

installGuard();

const items = (d: Record<string, unknown>) =>
  d.resource === 'pods' ? [pod('1', 'web-1', 'Running'), pod('2', 'web-2', 'Running')] : [];

test('a bulk action on two rows names both objects in the confirmation and submits one request', async ({
  page,
}) => {
  const socket = await setup(page, {}, { items });
  await page.goto(`/c/${cluster.path}/core/Pod`);
  const grid = page.getByRole('grid', { name: 'Pods' });
  await grid.getByRole('checkbox', { name: 'Select web-1' }).click();
  await grid.getByRole('checkbox', { name: 'Select web-2' }).click();

  await page.getByRole('toolbar', { name: 'Bulk actions' }).getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: /Delete 2 Pods/ });
  await expect(dialog).toContainText('web-1');
  await expect(dialog).toContainText('web-2');
  await dialog.getByRole('button', { name: /Delete 2 objects/ }).click();
  const opened = () => socket.received.filter((m) => m.op === 'run.open');
  await expect.poll(() => opened().length).toBe(1);
  const params = opened()[0]?.d?.params as { action: string; targets: { name: string }[] };
  expect(params.action).toBe('delete');
  expect(params.targets.map((t) => t.name)).toEqual(['web-1', 'web-2']);
});

test('the jobs panel shows how a job goes, asks for nothing, finds it after a reload, and offers Retry when it fails', async ({
  page,
}) => {
  const state = (over: object) => ({
    status: 'running',
    progress: { done: 1, total: 2, text: 'Processed 1 of 2 items' },
    message: '',
    ...over,
  });
  const requests: string[] = [];
  let ch = 0;
  const socket = await setup(
    page,
    {},
    {
      items,
      extra: (msg, send) => {
        if (msg.op !== 'run.open') return;
        ch = msg.ch;
        send({ ch, t: 'opened' });
        send({ ch, t: 'state', d: state({}) });
      },
    },
  );
  await page.goto(`/c/${cluster.path}/core/Pod`);
  const start = async () => {
    await page.getByRole('checkbox', { name: 'Select web-1' }).click();
    await page.getByRole('toolbar', { name: 'Bulk actions' }).getByRole('button', { name: 'Delete' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Delete 1 object/ })
      .click();
  };
  await start();
  const jobs = page.getByRole('region', { name: 'Jobs' });
  const bar = jobs.getByRole('progressbar', { name: 'Bulk delete 1 object progress' });
  await expect(bar).toHaveAttribute('aria-valuenow', '1');

  page.on('request', (r) => requests.push(r.url()));
  const sent = socket.received.length;
  await page.waitForTimeout(3_500);
  expect(requests).toEqual([]);
  expect(socket.received.slice(sent).filter((m) => m.ch !== 0)).toEqual([]);

  await page.reload();
  // Until it is opened, the bar only says how many jobs run and how many failed.
  await page.getByRole('button', { name: 'Jobs 1 running' }).click();
  await expect(bar).toBeVisible();
  expect(socket.received.filter((m) => m.op === 'run.open').map((m) => m.d?.attach)).toEqual([
    undefined,
    true,
  ]);
  socket.push({ ch, t: 'state', d: state({ status: 'succeeded' }) });
  await expect(jobs.getByText('Succeeded')).toBeVisible();

  await start();
  await expect(jobs.getByText('Running', { exact: true })).toBeVisible();
  const failures = [{ name: 'shop/web-1', message: 'Forbidden.' }];
  const progress = { done: 1, total: 1, text: '', failures };
  socket.push({ ch, t: 'state', d: state({ status: 'failed', message: '1 of 1 items failed', progress }) });
  await expect(jobs.getByText('Forbidden.')).toBeVisible();
  await jobs.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => socket.received.filter((m) => m.op === 'run.open').length).toBe(4);
});
