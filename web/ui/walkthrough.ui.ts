import { expect, test, type Page } from '@playwright/test';
import { openDemo, PROD } from './demo';
import { installGuard } from './guard';
import { screen } from './screen';

installGuard();

// The user walkthrough: what somebody who has not used Kubelook before does, on the demo's data (src/demo).
// Each step only clicks and types, from a page that the step before leaves, and ends in a picture.

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const details = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const resources = (page: Page) => page.getByRole('navigation', { name: 'Resources' });

/** Reads a message and closes it: it goes away by itself after a while, which must not happen during a picture. */
async function closeToast(page: Page, title: string) {
  const toast = page.getByRole('status').filter({ hasText: title });
  await toast.getByRole('button', { name: 'Close' }).click();
  await expect(toast).toHaveCount(0);
}

test('1: sign in', async ({ page }) => {
  await openDemo(page, '/', ['signed-out', 'new-user']);
  await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
  await expect(page.getByRole('heading', { name: 'Add your credentials' })).toBeVisible();
  await screen(page, '01-signed-in');
});

test('2 and 3: add a Vault token, see the clusters and open prod', async ({ page }) => {
  await openDemo(page, '/', ['new-user']);
  await button(page, 'Vault token').click();
  await page.locator('input[type=password]').fill('hvs.example');
  await button(page, 'Add Vault token').click();
  await closeToast(page, 'Added the Vault token');
  const clusters = page.getByRole('navigation', { name: 'Clusters' });
  await expect(clusters.getByRole('link', { name: /prod/ })).toBeVisible();
  await expect(clusters.getByRole('link', { name: /staging/ })).toBeVisible();
  await screen(page, '02-clusters');
  await clusters.getByRole('link', { name: /prod/ }).click();
  await expect(page.getByRole('heading', { name: 'Open prod as' })).toBeVisible();
  // the tooltip of the cluster under the pointer comes after a moment
  await page.mouse.move(700, 700);
  await expect(page.getByText('prod · not opened')).toHaveCount(0);
  await screen(page, '03-role');
  await button(page, 'platform-admin').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByText('4 failing')).toBeVisible();
  await screen(page, '03-prod');
});

test('4: find the pods of the namespace shop and tell which are healthy', async ({ page }) => {
  await openDemo(page, PROD);
  await resources(page).getByRole('link', { name: 'Pods', exact: true }).click();
  await button(page, 'Namespaces all')
    .or(page.getByRole('button', { name: /^Namespaces/ }))
    .first()
    .click();
  await page.getByRole('checkbox', { name: 'shop' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByText('ledger-7d5b9f6c4-x2v9k')).toHaveCount(0);
  await expect(page.getByText('CrashLoopBackOff')).toHaveCount(2);
  await screen(page, '04-pods-of-shop');
});

test('5: read the logs of orders, show only the errors and pause the stream', async ({ page }) => {
  await openDemo(page, `${PROD}/core/Pod`);
  await page
    .getByRole('button', { name: /^Actions for orders-/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'View logs' }).click();
  const dock = page.getByRole('region', { name: 'Dock' });
  await expect(dock.getByText('slow query').first()).toBeVisible();
  await button(page, 'Levels and fields').click();
  for (const level of ['TRACE', 'DEBUG', 'INFO', 'WARN'])
    await dock.getByRole('checkbox', { name: level }).click();
  await button(page, 'Pause').click();
  await expect(dock.getByText('slow query')).toHaveCount(0);
  await expect(dock.getByText(/recommendations unavailable/).first()).toBeVisible();
  await screen(page, '05-errors-of-orders');
});

test('6: open a shell in worker and list /data', async ({ page }) => {
  await openDemo(page, `${PROD}/core/Pod`);
  await page
    .getByRole('button', { name: /^worker-/ })
    .first()
    .click();
  await button(page, 'Open shell').click();
  await expect(page.getByText('This is a demo shell.')).toBeVisible();
  await page.getByRole('region', { name: 'Dock' }).locator('.xterm').click();
  await page.keyboard.type('ls /data');
  await page.keyboard.press('Enter');
  await expect(page.locator('.xterm').getByText('hello.txt')).toBeVisible();
  await screen(page, '06-shell-in-worker');
});

test('7: open /data/hello.txt in the file browser, change it and save it', async ({ page }) => {
  await openDemo(page, `${PROD}/core/Pod`);
  await page
    .getByRole('button', { name: /^worker-/ })
    .first()
    .click();
  await details(page).getByRole('tab', { name: 'Files' }).click();
  await button(page, 'data').click();
  await button(page, 'hello.txt').click();
  await expect(page.locator('.view-lines').getByText('Hello from the worker.')).toBeVisible();
  await page.locator('.view-line').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Changed.');
  await button(page, 'Save').click();
  await expect(page.getByText(/^32 B/)).toBeVisible();
  await expect(page.locator('.view-lines').getByText('Hello from the worker. Changed.')).toBeVisible();
  await screen(page, '07-file-saved');
});

test('8: edit the ConfigMap shop-settings, preview the change and save it', async ({ page }) => {
  await openDemo(page, PROD);
  await resources(page).getByRole('link', { name: 'ConfigMaps' }).click();
  await page.getByRole('button', { name: 'shop-settings', exact: true }).click();
  await details(page).getByRole('tab', { name: 'YAML' }).click();
  await page.locator('.view-line').filter({ hasText: 'free-shipping-from' }).click();
  for (const key of ['End', 'ArrowLeft', 'Backspace', 'Backspace']) await page.keyboard.press(key);
  await page.keyboard.type('75');
  await button(page, 'Preview').click();
  await expect(page.locator('.diff-add').filter({ hasText: '75' })).toBeVisible();
  await screen(page, '08-preview');
  await button(page, 'Save').click();
  await expect(button(page, 'Save')).toBeDisabled();
});

test('9: scale the Deployment web to 3, then restart it', async ({ page }) => {
  await openDemo(page, PROD);
  await resources(page).getByRole('link', { name: 'Deployments' }).click();
  await page.getByRole('button', { name: 'web', exact: true }).click();
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Scale…' }).click();
  await page.getByRole('dialog').getByLabel('Replicas').fill('3');
  await button(page, 'Scale').click();
  await expect(
    details(page)
      .locator('.dash-tile')
      .filter({ hasText: /^Ready/ }),
  ).toHaveText('Ready3 of 3');
  await closeToast(page, 'Scaled');
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Restart' }).click();
  await button(page, 'Restart').click();
  await closeToast(page, 'Restarted: Deployment web');
  await screen(page, '09-restarted');
});

test('10: reveal the value of the Secret payment-gateway', async ({ page }) => {
  await openDemo(page, PROD);
  await resources(page).getByRole('link', { name: 'Secrets', exact: true }).click();
  await page.getByRole('button', { name: 'payment-gateway', exact: true }).click();
  await button(page, 'Reveal api-key').click();
  await expect(page.getByText('demo-gateway-key')).toBeVisible();
  await screen(page, '10-secret');
});

test('11: find the cluster overview and say whether anything is failing', async ({ page }) => {
  await openDemo(page, `${PROD}/core/Pod`);
  await resources(page).getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('link', { name: '4 failing' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pods' })).toBeVisible();
  await screen(page, '11-failing');
});

test('12: find Settings, switch to the dark theme and replace the Vault token', async ({ page }) => {
  await openDemo(page, PROD);
  await page.getByRole('button', { name: /Ada/ }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await page.getByLabel('Theme').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
  await button(page, 'New token for vault.example.com').click();
  await page.getByLabel('New token', { exact: true }).fill('hvs.example');
  await button(page, 'Use the new token').click();
  await closeToast(page, 'Replaced the token for vault.example.com');
  await screen(page, '12-settings');
});

test('13: sign out', async ({ page }) => {
  await openDemo(page, PROD);
  await page.getByRole('button', { name: /Ada/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByText('Kubernetes cluster explorer')).toBeVisible();
  await screen(page, '13-signed-out');
});
