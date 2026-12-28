/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `vite build --mode ui` is the build the UI tests open (playwright.config.ts): the app plus the gallery of
// components (PLAN.md §3.4) and the demo (the app on made-up data), in its own folder, so the production build in
// dist/ never contains them.
export default defineConfig(({ mode }) => ({
  ...(mode === 'ui' && { input: { main: 'index.html', gallery: 'gallery.html', demo: 'demo.html' } }),
  plugins: [react()],
  resolve: {
    alias: [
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
