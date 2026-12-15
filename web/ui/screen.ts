import { expect, type Page } from '@playwright/test';

/** The viewport every screenshot is taken at (PLAN.md §3.2). */
export const SCREEN = { width: 1440, height: 900 } as const;

const SCHEMES = ['light', 'dark'] as const;

/**
 * Screenshots the page as it is now, once per colour scheme, as `<name>-light.png` and `<name>-dark.png`.
 * The app follows the system colour scheme while the user's theme setting is "system", which is what the
 * stand-in API answers, so emulating the scheme switches the theme without reloading the page.
 */
export async function screen(page: Page, name: string): Promise<void> {
  await page.setViewportSize(SCREEN);
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`${name}-${colorScheme}.png`, {
      animations: 'disabled',
      caret: 'hide',
    });
  }
}
