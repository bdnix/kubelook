import { expect, test } from '@playwright/test';
import { openDemo } from './demo';

// The order of the style sheets differs between the builds: in the production build ours come before Mantine's. In a
// cascade layer Mantine's rules lose to ours whatever the order is, so both builds look the same.
test("Mantine's rules are in a cascade layer, so ours win in every build", async ({ page }) => {
  await openDemo(page, '/');
  await expect(page.getByRole('heading', { name: 'Choose a cluster' })).toBeVisible();
  const found = await page.evaluate(() => {
    const count = { layered: 0, loose: [] as string[] };
    const walk = (rules: CSSRuleList, layered: boolean) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule && /\.m_[0-9a-f]+/.test(rule.selectorText)) {
          if (layered) count.layered++;
          else count.loose.push(rule.selectorText);
        } else if (rule instanceof CSSGroupingRule)
          walk(rule.cssRules, layered || rule instanceof CSSLayerBlockRule);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules, false);
    return count;
  });
  expect(found.loose).toEqual([]);
  expect(found.layered).toBeGreaterThan(100);
});
