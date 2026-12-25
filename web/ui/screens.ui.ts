import { expect, test } from '@playwright/test';
import { installGuard } from './guard';
import { screen } from './screen';

installGuard();

// One screenshot per gallery section, so each design is approved on its own (PLAN.md §3.4).
for (const [id, title] of [
  ['button', 'Button'],
  ['form', 'Form fields'],
  ['states', 'Empty, loading and usage'],
  ['table', 'Table'],
  ['tabs', 'Tabs'],
  ['confirm', 'Confirm dialog'],
  ['banner', 'Banner'],
  ['status-badge', 'Status badge'],
] as const) {
  test(`the gallery shows ${title}`, async ({ page }) => {
    await page.goto(`/gallery.html?section=${id}`);
    await expect(page.getByRole('region', { name: title })).toBeVisible();
    await screen(page, `gallery-${id}`);
  });
}

test('the gallery shows Menu, open', async ({ page }) => {
  await page.goto('/gallery.html?section=menu');
  await page.getByRole('button', { name: 'Actions' }).click();
  await expect(page.getByRole('menu', { name: 'Actions' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'View logs' }).hover();
  await screen(page, 'gallery-menu');
});

// The clock is frozen, so the success toast does not leave before both screenshots are taken.
test('the gallery shows Toast', async ({ page }) => {
  await page.clock.install();
  await page.goto('/gallery.html?section=toast');
  await expect(page.getByRole('status')).toContainText('Restarted deployment web');
  await screen(page, 'gallery-toast');
});

test('the token sheet', async ({ page }) => {
  await page.goto('/gallery.html?section=tokens');
  await expect(page.getByRole('region', { name: 'Tokens' })).toBeVisible();
  await screen(page, 'tokens');
});

// A static mock of the pods screen in the approved look: the reference for Stages 3 and 4, which replace it.
test('the pods screen mock', async ({ page }) => {
  await page.goto('/gallery.html?section=screen-pods');
  await expect(page.getByRole('region', { name: 'Pods screen' })).toBeVisible();
  await screen(page, 'pods-mock');
});

// The pods screen with one overlay or state each: what the owner approves next, in use.
for (const [variant, title] of [
  ['details', 'Pod details'],
  ['menu', 'Row menu'],
  ['confirm', 'Delete confirmation'],
  ['empty', 'Empty namespace'],
  ['loading', 'Loading'],
] as const) {
  test(`the pods screen mock: ${title}`, async ({ page }) => {
    await page.goto(`/gallery.html?section=screen-pods-${variant}`);
    await expect(page.getByRole('region', { name: title })).toBeVisible();
    await screen(page, `pods-mock-${variant}`);
  });
}
