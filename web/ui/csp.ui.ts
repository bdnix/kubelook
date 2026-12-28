import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installGuard } from './guard';
import { mockApi, unauthenticated } from './helpers';

installGuard();

/** The Content-Security-Policy the server sends, read from its source so the two cannot drift. */
function serverPolicy(): string {
  const source = readFileSync(new URL('../../internal/httpapi/middleware.go', import.meta.url), 'utf8');
  const constant = /const contentSecurityPolicy = ((?:"[^"]*"\s*\+?\s*)+)/.exec(source)?.[1];
  if (!constant) throw new Error('contentSecurityPolicy not found in internal/httpapi/middleware.go');
  return [...constant.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join('');
}

test.describe('under the server Content-Security-Policy', () => {
  test.beforeEach(async ({ page }) => {
    const policy = serverPolicy();
    expect(policy).toContain("script-src 'self'");
    await page.route(
      (url) => url.pathname === '/' || url.pathname.endsWith('.html'),
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          headers: { ...response.headers(), 'content-security-policy': policy },
        });
      },
    );
  });

  test('the app loads its scripts, styles and font', async ({ page }) => {
    await mockApi(page, { 'GET /me': (r) => r.fulfill(unauthenticated) });
    await page.goto('/');
    await expect(page.getByText('Kubernetes cluster explorer')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px "Figtree Variable"', 'Kubelook'))).toBe(true);
  });

  test('the themed gallery renders', async ({ page }) => {
    await page.goto('/gallery.html?section=tokens');
    await expect(page.getByRole('button', { name: 'Primary' })).toBeVisible();
  });
});
