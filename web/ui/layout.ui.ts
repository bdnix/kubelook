import { expect, test, type Page } from '@playwright/test';
import { cluster, discovery, pod, setup } from './fixtures';
import { installGuard } from './guard';
import { json, me } from './helpers';
import { screen } from './screen';

installGuard();

// The frame of the app on the real screens (PLAN.md U3.1), with the fixture names of the walkthrough (§6).

const pods = ['cart', 'orders', 'payment-gateway', 'search-indexer', 'web', 'worker'].map((n, i) =>
  pod(String(i), `${n}-${i}`, n === 'cart' ? 'Pending' : 'Running'),
);
const items = (d: Record<string, unknown>) => (d.resource === 'pods' ? pods : []);

const vault = (name: string, state = 'closed', roles = ['devops-role']) => ({
  id: `v:${name}`,
  name,
  state,
  roles,
  ...(state === 'open' ? { selectedRole: roles[0] } : {}),
});
const sources = {
  sources: [
    {
      type: 'vault',
      vault: 'main',
      label: 'vault.example.com',
      status: 'ok',
      clusters: [
        vault('prod', 'open'),
        vault('staging'),
        vault('dev', 'closed', ['devops-role', 'viewer-role']),
        vault('edge-eu', 'disconnected'),
      ],
    },
    {
      type: 'kubeconfig',
      label: 'homelab',
      status: 'ok',
      clusters: [{ id: 'k:homelab/pi', name: 'pi', state: 'closed' }],
    },
  ],
};

const served = (group: string, resource: string, kind: string, namespaced = true) => ({
  ...discovery.resources[0],
  group,
  resource,
  kind,
  namespaced,
});
const routes = {
  'GET /me': (r) => r.fulfill(json({ ...me, settings: { ...me.settings, favouriteClusters: ['v:prod'] } })),
  'GET /clusters': (r) => r.fulfill(json(sources)),
  'GET /jobs': (r) => r.fulfill(json({ jobs: [] })),
  [`GET /clusters/${cluster.path}/discovery`]: (r) =>
    r.fulfill(
      json({
        ...discovery,
        resources: [
          ...discovery.resources,
          served('apps', 'statefulsets', 'StatefulSet'),
          served('batch', 'jobs', 'Job'),
          served('', 'services', 'Service'),
          served('keda.sh', 'scaledobjects', 'ScaledObject'),
          served('shop.example.com', 'coupons', 'Coupon'),
        ],
      }),
    ),
  [`GET /clusters/${cluster.path}/modules`]: (r) =>
    r.fulfill(
      json({
        modules: [
          {
            name: 'keda',
            active: true,
            kinds: [
              {
                group: 'keda.sh',
                version: 'v1',
                resource: 'scaledobjects',
                kind: 'ScaledObject',
                namespaced: true,
              },
            ],
          },
        ],
      }),
    ),
} satisfies Parameters<typeof setup>[1];

const logs: NonNullable<Parameters<typeof setup>[2]>['extra'] = (msg, send) => {
  if (msg.op !== 'logs.open') return;
  send({ ch: msg.ch, t: 'opened' });
  send({
    ch: msg.ch,
    t: 'lines',
    d: {
      lines: [
        { ts: '2026-12-25T09:00:00Z', text: 'level=info msg="listening on :8080"' },
        { ts: '2026-12-25T09:00:04Z', text: 'level=error msg="payment declined" order=1042' },
      ],
    },
  });
};

const list = `/c/${cluster.path}/core/Pod`;
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const dock = (page: Page) => page.getByRole('region', { name: 'Dock' });

async function openPods(page: Page, path = list) {
  await setup(page, routes, { items, extra: logs });
  await page.goto(path);
  await expect(page.getByRole('grid', { name: 'Pods' }).getByText('orders-1')).toBeVisible();
}
async function openLogs(page: Page) {
  await drawer(page).getByRole('tab', { name: 'Logs' }).click();
  await drawer(page).getByRole('button', { name: 'Open logs for orders-1' }).click();
  await expect(dock(page).getByText('payment declined')).toBeVisible();
}
const width = async (page: Page) => Math.round((await drawer(page).boundingBox())?.width ?? 0);

test('the empty shell: no cluster chosen', async ({ page }) => {
  await setup(page, routes);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Choose a cluster' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Resources' })).toHaveCount(0);
  await screen(page, 'shell-empty');
});

test('the shell with a cluster open', async ({ page }) => {
  await openPods(page);
  await expect(page.getByRole('link', { name: 'KEDA' })).toBeVisible();
  await screen(page, 'shell-cluster');
});

test('the shell with the drawer open', async ({ page }) => {
  await openPods(page, `/c/${cluster.path}/ns/shop/core/Pod/orders-1`);
  await expect(drawer(page).getByRole('heading', { name: 'orders-1' })).toBeVisible();
  await screen(page, 'shell-drawer');
});

test('the shell with the dock open', async ({ page }) => {
  await openPods(page, `/c/${cluster.path}/ns/shop/core/Pod/orders-1`);
  await openLogs(page);
  await drawer(page).getByRole('button', { name: 'Close details' }).click();
  await expect(drawer(page)).toHaveCount(0);
  await screen(page, 'shell-dock');
});

test('the rail and the sidebar collapse, and stay so after a reload', async ({ page }) => {
  await openPods(page);
  await page.getByRole('button', { name: 'Collapse the cluster list' }).click();
  await page.getByRole('button', { name: 'Hide the resource list' }).click();
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Pods' }).getByText('orders-1')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Resources' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Expand the cluster list' })).toBeVisible();
  await screen(page, 'shell-collapsed');
});

test('dragging the edge of the drawer resizes it, and the width is kept after a reload', async ({ page }) => {
  await openPods(page, `/c/${cluster.path}/ns/shop/core/Pod/orders-1`);
  await expect(drawer(page).getByRole('heading', { name: 'orders-1' })).toBeVisible();
  const before = await width(page);
  const edge = await page.getByRole('separator', { name: 'Resize the details' }).boundingBox();
  if (!edge) throw new Error('the drawer has no edge to drag');
  await page.mouse.move(edge.x + edge.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 - 100, 400, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => width(page)).toBe(before + 100);
  await page.reload();
  await expect(drawer(page).getByRole('heading', { name: 'orders-1' })).toBeVisible();
  await expect.poll(() => width(page)).toBe(before + 100);
});

test('the dock collapses to its bar and gives its room back to the list', async ({ page }) => {
  await openPods(page, `/c/${cluster.path}/ns/shop/core/Pod/orders-1`);
  await openLogs(page);
  const height = async () => (await dock(page).boundingBox())?.height ?? 0;
  const open = await height();
  await dock(page).getByRole('button', { name: 'Collapse the dock' }).click();
  await expect.poll(height).toBeLessThan(50);
  await dock(page).getByRole('button', { name: 'Expand the dock' }).click();
  await expect.poll(height).toBe(open);
});

test('Escape closes the menu or the namespace list in front, not the drawer behind it', async ({ page }) => {
  await openPods(page, `/c/${cluster.path}/ns/shop/core/Pod/orders-1`);
  await expect(drawer(page).getByRole('heading', { name: 'orders-1' })).toBeVisible();
  await page.getByRole('button', { name: 'Account: Ada' }).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(drawer(page)).toBeVisible();
  await page.getByRole('button', { name: 'Namespaces: all' }).click();
  await expect(page.getByRole('group', { name: 'Namespaces' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: 'Namespaces' })).toHaveCount(0);
  await expect(drawer(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
});
