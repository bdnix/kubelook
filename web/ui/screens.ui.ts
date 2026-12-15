import { expect, test } from '@playwright/test';
import { installGuard } from './guard';
import { screen } from './screen';

installGuard();

// One screenshot per gallery section, so each design is approved on its own (PLAN.md §3.4).
for (const [id, title] of [
  ['tokens', 'Tokens'],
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
