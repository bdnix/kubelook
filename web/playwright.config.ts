import { defineConfig } from '@playwright/test';

// Browser UI tests: the built web app in a real Chromium, with the API answered by the tests
// (page.route). No backend, Vault or cluster is needed; the full-stack browser tests are Step 7.10.
export default defineConfig({
  testDir: 'ui',
  testMatch: '*.ui.ts',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    launchOptions: {
      // Skia picks its drawing code by the CPU, and a pixel on an edge can differ between two models of CI machine.
      // This holds it to the same code everywhere, and paints what changed whole instead of over what was there.
      args: ['--disable-skia-runtime-opts', '--disable-partial-raster'],
      // Set where Chromium is installed outside Playwright's own cache.
      executablePath: process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'] || undefined,
    },
  },
  // Every pixel is compared, with a per-pixel tolerance of 0.01 (YIQ). Playwright's default, 0.2, let a change between two
  // dark colours (0.15) pass unseen, and a change of one palette shade is about 0.10. Exactly 0 fails between CPUs:
  // the pinned image smooths curved edges one or two levels differently on a CI runner than emulated on a Mac
  // (at most 0.0052), and 0.01 still catches a change of four grey levels (0.015).
  expect: { timeout: 10_000, toHaveScreenshot: { threshold: 0.01, maxDiffPixels: 0 } },
  // Screenshots (ui/screen.ts) are compared only inside the pinned Playwright image (hack/ui-image.sh), where
  // CI runs them and their baselines are made: another machine renders fonts differently. Elsewhere the
  // tests still run and only skip the comparison.
  ignoreSnapshots: process.env['KUBELOOK_SCREENSHOTS'] !== '1',
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    // The app with the gallery page (vite.config.ts, mode "ui").
    command:
      'npx vite build --mode ui && npx vite preview --mode ui --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
