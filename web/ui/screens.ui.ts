import { expect, test } from '@playwright/test';
import { installGuard } from './guard';
import { screen } from './screen';

installGuard();

test('the gallery shows the shared components', async ({ page }) => {
  await page.goto('/gallery.html');
  await expect(page.getByRole('heading', { name: 'Gallery', level: 1 })).toBeVisible();
  await screen(page, 'gallery');
});
