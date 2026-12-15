import { expect, test } from '@playwright/test';
import { installGuard } from './guard';
import { screen } from './screen';

installGuard();

// One screenshot per gallery section, so each design is approved on its own (PLAN.md §3.4).
for (const [id, title] of [
  ['button', 'Button'],
  ['banner', 'Banner'],
  ['status-badge', 'Status badge'],
] as const) {
  test(`the gallery shows ${title}`, async ({ page }) => {
    await page.goto(`/gallery.html?section=${id}`);
    await expect(page.getByRole('region', { name: title })).toBeVisible();
    await screen(page, `gallery-${id}`);
  });
}

// The candidate looks of D3, side by side for the owner to choose from.
for (const direction of ['slate', 'mantine', 'violet']) {
  test(`the token sheet of the ${direction} direction`, async ({ page }) => {
    await page.goto(`/gallery.html?section=tokens&direction=${direction}`);
    await expect(page.getByRole('region', { name: 'Tokens' })).toBeVisible();
    await screen(page, `tokens-${direction}`);
  });
}

// A real screen in each candidate look, to judge the look in use.
for (const direction of ['slate', 'mantine', 'violet']) {
  test(`the pods screen in the ${direction} direction`, async ({ page }) => {
    await page.goto(`/gallery.html?section=screen-pods&direction=${direction}`);
    await expect(page.getByRole('region', { name: 'Pods screen' })).toBeVisible();
    await screen(page, `pods-${direction}`);
  });
}
