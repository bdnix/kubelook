import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import base from '../../../vite.config';

const src = fileURLToPath(new URL('../../', import.meta.url));

/** The file of the app, and the file here that takes its place. */
const NEXT: Record<string, string> = {
  'features/overview/OverviewPage.tsx': 'OverviewPage.tsx',
  'features/details/OverviewTab.tsx': 'OverviewTab.tsx',
  'features/metrics/MetricsPanel.tsx': 'MetricsPanel.tsx',
  'components/Graph.tsx': 'Graph.tsx',
  'features/resourcemap/legend.tsx': 'legend.tsx',
  'features/clusters/ClusterRail.tsx': 'ClusterRail.tsx',
  'features/clusters/ClusterPage.tsx': 'ClusterPage.tsx',
  'features/shell/TopBar.tsx': 'TopBar.tsx',
  'features/shell/Layout.tsx': 'Layout.tsx',
  'features/auth/SignInPage.tsx': 'SignInPage.tsx',
  'theme/theme.ts': 'theme.ts',
  'adapters/xterm/Terminal.tsx': 'Terminal.tsx',
  'adapters/monaco/useEditorTheme.ts': 'useEditorTheme.ts',
  'demo/api.ts': 'api.ts',
};

function next(): Plugin {
  return {
    name: 'next-design',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer || importer.includes('/demo/next/')) return null;
      const found = await this.resolve(source, importer, { skipSelf: true });
      const to = found?.id.startsWith(src) ? NEXT[found.id.slice(src.length)] : undefined;
      return to ? `${src}demo/next/${to}` : null;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: () => [
        { tag: 'link', attrs: { rel: 'icon', type: 'image/png', href: './src/demo/next/brand/favicon.png' } },
      ],
    },
  };
}

export default defineConfig((env) => {
  const app = typeof base === 'function' ? base(env) : base;
  return {
    resolve: (app as { resolve: object }).resolve,
    base: './',
    plugins: [next(), react()],
    build: {
      outDir: process.env.OUT ?? 'dist-next',
      emptyOutDir: true,
      rolldownOptions: { input: 'demo.html', output: { codeSplitting: false } },
    },
  };
});
