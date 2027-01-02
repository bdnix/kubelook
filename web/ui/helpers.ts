import type { Page, Route } from '@playwright/test';

export const me = {
  user: { id: 'u1', provider: 'google', email: 'ada@example.com', name: 'Ada' },
  csrfToken: 'csrf-1',
  settings: { favouriteClusters: [], watchIdleSeconds: 30, theme: 'system' },
  maintenanceBanner: '',
  features: {
    kubeconfig: true,
    fileBrowser: true,
    nodeShell: false,
    helmVersion: 4,
    modules: {},
  },
  limits: {
    fileTransferBytes: 1,
    logsHistoryMaxLines: 2,
    logsLiveBufferLines: 3,
    vaultExpiryWarningSeconds: 1800,
  },
  vault: {
    id: 'main',
    address: 'https://vault.example.com',
    allowedAddresses: [],
    mountPrefix: 'kubernetes/',
    credsNamespace: 'itops',
  },
  keyId: 'k1',
};

export const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

export const unauthenticated = json({ error: { code: 'unauthenticated', message: 'Sign in.' } }, 401);

type Handler = (route: Route) => Promise<void> | void;

/** Answers API requests from a table of "METHOD /path" → handler. Anything else is a 404 that fails the test. */
export async function mockApi(page: Page, routes: Record<string, Handler>): Promise<string[]> {
  const unhandled: string[] = [];
  // Every page connects. A test that plays the server routes the socket again (mockSocket).
  await page.routeWebSocket('**/api/v1/ws', () => undefined);
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname.replace('/api/v1', '')}`;
    const handler = routes[key];
    if (!handler) {
      unhandled.push(key);
      await route.fulfill(json({ error: { code: 'not_found', message: key } }, 404));
      return;
    }
    await handler(route);
  });
  return unhandled;
}

/**
 * The text of the Monaco editor on the page. Monaco draws text in `.view-line` elements, which have no
 * role to find them by: reading through that class is the one place the tests depend on its markup.
 */
export async function editorText(page: Page): Promise<string> {
  const lines = await page.locator('.monaco-editor .view-line').allInnerTexts();
  return lines.join('\n').replaceAll(' ', ' ');
}

/** The validation markers Monaco draws; monaco-yaml reports a schema mismatch as a warning, a syntax error as an error. */
export function editorErrors(page: Page) {
  return page.locator('.monaco-editor .squiggly-error, .monaco-editor .squiggly-warning');
}
