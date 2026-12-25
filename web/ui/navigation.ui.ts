import { expect, test } from '@playwright/test';
import { cluster, pod, setup } from './fixtures';
import { installGuard } from './guard';
import { json } from './helpers';

installGuard();

const items = (d: Record<string, unknown>) => (d.resource === 'pods' ? [pod('1', 'web-1', 'Running')] : []);

test('Ctrl+K opens the command palette and Enter goes to the chosen kind', async ({ page }) => {
  await setup(page, {}, { items });
  await page.goto(`/c/${cluster.path}/core/ConfigMap`);
  // the hotkey handler is mounted with the signed-in shell: wait for it
  await expect(page.getByRole('navigation', { name: 'Resources' })).toBeVisible();
  await page.keyboard.press('Control+k');

  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Go to' }).fill('Pods');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/c/v(:|%3A)prod/core/Pod$`));
  await expect(palette).toHaveCount(0);
});

test('a cluster opens with the role chosen in the rail', async ({ page }) => {
  let role: string | undefined;
  await setup(page, {
    'GET /clusters': (r) =>
      r.fulfill(
        json({
          sources: [
            {
              type: 'vault',
              label: 'Vault',
              status: 'ok',
              clusters: [
                {
                  id: cluster.id,
                  name: 'prod',
                  state: role === undefined ? 'closed' : 'open',
                  roles: ['devops-role', 'viewer-role'],
                  selectedRole: role,
                },
                // Home opens an only cluster by itself (D4), before a role can be chosen.
                { id: 'v:dev', name: 'dev', state: 'closed' },
              ],
            },
          ],
        }),
      ),
    [`POST /clusters/${cluster.path}/open`]: (r) => {
      role = (r.request().postDataJSON() as { role?: string }).role ?? 'devops-role';
      return r.fulfill(json({ state: 'open', role }));
    },
  });
  await page.goto('/');
  const rail = page.getByRole('navigation', { name: 'Clusters' });
  await rail.getByLabel('Role for prod').selectOption('viewer-role');
  await rail.getByRole('link', { name: 'prod' }).click();
  // the picker locks once the cluster is open
  await expect(rail.getByLabel('Role for prod')).toBeDisabled();
  await expect(rail.getByLabel('Role for prod')).toHaveValue('viewer-role');
  expect(role).toBe('viewer-role');
});

test('a deep link to a cluster that is not in the session shows the message', async ({ page }) => {
  await setup(page, {
    'GET /clusters/other/discovery': (r) =>
      r.fulfill(
        json(
          {
            error: { code: 'cluster_unavailable', message: "This cluster isn't available in your session." },
          },
          404,
        ),
      ),
  });
  await page.goto('/c/other/core/Pod');
  await expect(
    page.getByText("This cluster isn't available in your session", { exact: false }),
  ).toBeVisible();
});
