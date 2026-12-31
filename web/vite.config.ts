/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Fails the build when Monaco's own copy of DOMPurify is in it, or when no DOMPurify is: npm audit sees only the
 * package, so nothing else would notice that the alias below stopped matching.
 */
function onlyPackagedDompurify(): Plugin {
  return {
    name: 'kubelook:only-packaged-dompurify',
    apply: 'build',
    generateBundle(_options, bundle) {
      const copies = Object.values(bundle)
        .flatMap((file) => (file.type === 'chunk' ? Object.keys(file.modules) : []))
        .filter((id) => /\/(dompurify|purify)[^/]*\.m?js$/.test(id));
      if (copies.length !== 1 || !copies[0]?.includes('/node_modules/dompurify/')) {
        this.error(
          `the build must contain DOMPurify once, from the dompurify package; found: ${copies.join(', ') || 'none'}`,
        );
      }
    },
  };
}

// `vite build --mode ui` is the build the UI tests open (playwright.config.ts): the app plus the gallery of
// components (PLAN.md §3.4) and the demo (the app on made-up data), in its own folder, so the production build in
// dist/ never contains them.
export default defineConfig(({ mode }) => ({
  ...(mode === 'ui' && { input: { main: 'index.html', gallery: 'gallery.html', demo: 'demo.html' } }),
  plugins: [react(), onlyPackagedDompurify()],
  resolve: {
    alias: [
      // monaco-editor imports its own old copy of DOMPurify by this path, which the npm override cannot reach. Use the
      // package instead, whose version package.json sets. Drop it when Monaco's own copy has no open advisory.
      { find: /^\.\/dompurify\/dompurify\.js$/, replacement: 'dompurify' },
      // monaco-editor 0.57 maps its subpaths through "exports"; monaco-worker-manager (a dependency of
      // monaco-yaml) still imports the old file path. Point it at the file.
      {
        find: /^monaco-editor\/esm\/vs\/(.*)$/,
        replacement: `${fileURLToPath(new URL('./node_modules/monaco-editor/esm/vs', import.meta.url))}/$1`,
      },
    ],
  },
  build: { outDir: mode === 'ui' ? 'dist-ui' : 'dist', sourcemap: false },
  server: { proxy: { '/api': 'http://localhost:8080', '/auth': 'http://localhost:8080' } },
  test: {
    // longer than a test waits for one thing (src/test/setup.ts)
    testTimeout: 15_000,
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json-summary', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/main.tsx', // browser bootstrap (createRoot)
        // thin wrappers around libraries that need a real browser (canvas, workers, layout)
        'src/adapters/monaco/**',
        'src/adapters/xterm/**',
        'src/test/**', // test helpers
        'src/gallery/**', // the gallery page of the UI tests, not in the production build
        'src/demo/**', // the demo page of the UI tests, not in the production build
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts', // type declarations
      ],
    },
  },
}));
