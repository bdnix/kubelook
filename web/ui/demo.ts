import type { Page } from '@playwright/test';

/** The time in every picture of the demo, so ages and dates never change. */
const NOW = new Date('2026-12-01T10:00:00Z');

export const PROD = '/c/v%3Aprod';

/**
 * Opens a page of the whole app on the demo's data (src/demo), which answers in the browser. The clock stands still
 * and no new log lines arrive. `as` is the user's state: signed out, or without credentials yet.
 */
export async function openDemo(
  page: Page,
  path: string,
  as: readonly ('signed-out' | 'new-user')[] = [],
): Promise<void> {
  await page.clock.setFixedTime(NOW);
  // Before anything is clicked: a button rises by a pixel under the pointer, and a pop-up opened from it would stay
  // where the button was when the motion is turned off for the picture (screen.ts).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const query = ['still', ...as.map((a) => `as=${a}`)].join('&');
  await page.goto(`/demo.html?${query}#${path}`);
  // The text moves when the font arrives: a click before that can leave the pointer on another button.
  await page.evaluate(() => document.fonts.load('500 14px "Figtree Variable"', 'Kubelook'));
}
