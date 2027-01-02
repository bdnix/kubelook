import { expect, test } from '@playwright/test';
import { cluster, pod, setup } from './fixtures';
import { installGuard } from './guard';
import { editorText, json } from './helpers';

installGuard();

// The real Monaco editor opens text files; its worker may report problems of its own for a plain text model.
const items = (d: Record<string, unknown>) => (d.resource === 'pods' ? [pod('1', 'web-1', 'Running')] : []);
const base64 = (s: string) => Buffer.from(s).toString('base64');

test('the Files tab lists a directory, opens a text file in the editor and shows the conflict message', async ({
  page,
}) => {
  const stat = { size: 11, modified: '2026-11-20 00:00' };
  await setup(
    page,
    {
      [`GET /clusters/${cluster.path}/files`]: (r) =>
        r.fulfill(
          json({
            skipped: 0,
            entries: [
              { name: 'notes.txt', type: 'file', mode: '-rw-r--r--', ...stat },
              { name: 'logs', type: 'dir', mode: 'drwxr-xr-x', ...stat, size: 0 },
            ],
          }),
        ),
      [`GET /clusters/${cluster.path}/files/content`]: (r) =>
        r.fulfill(json({ data: base64('hello files'), binary: false, truncated: false, stat })),
      [`PUT /clusters/${cluster.path}/files/content`]: (r) => {
        expect(r.request().postData()).toBe('hello files more');
        return r.fulfill(
          json(
            {
              error: { code: 'conflict', message: 'The file changed in the container after you opened it.' },
            },
            409,
          ),
        );
      },
    },
    { items },
  );
  await page.goto(`/c/${cluster.path}/ns/shop/core/Pod/web-1`);
  const drawer = page.getByRole('complementary', { name: 'Details' });
  await drawer.getByRole('tab', { name: 'Files' }).click();

  const list = drawer.getByRole('table', { name: 'Files' });
  await expect(list.getByRole('button', { name: 'notes.txt', exact: true })).toBeVisible();
  await expect(list.getByRole('button', { name: 'logs', exact: true })).toBeVisible();

  await list.getByRole('button', { name: 'notes.txt', exact: true }).click();
  await expect.poll(() => editorText(page)).toContain('hello files');

  await page.locator('.monaco-editor').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' more');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer.getByText('The file changed in the container after you opened it.')).toBeVisible();
});
