// Answers the app's API calls from the demo data, in the browser. The demo page has no server.
import type { K8sObject } from '../state/live';
import { ago, inventory, jobs, modules, nodeNames, objects, releases, served, usage } from './data';
import { changed } from './socket';

// demo.html?as=signed-out, ?as=new-user, or both for somebody's first visit.
const as = new URLSearchParams(window.location.search).getAll('as');
const state = {
  signedIn: !as.includes('signed-out'),
  empty: as.includes('new-user'),
  open: new Set(as.includes('new-user') ? [] : ['v:prod']),
  settings: {
    favouriteClusters: ['v:prod'],
    namespaceFilters: {} as Record<string, string[]>,
    columnPresets: {},
    filterSets: [
      { name: 'Not running', kind: 'Pod', query: 'status.phase != Running' },
      { name: 'Shop namespace', kind: 'Pod', query: 'metadata.namespace = shop' },
    ],
    watchIdleSeconds: 30,
    theme: 'system',
  },
};

const VAULT = ['prod', 'staging', 'dev'].map((name) => ({
  id: `v:${name}`,
  name,
  get state() {
    return state.open.has(`v:${name}`) ? 'open' : 'closed';
  },
  roles: ['platform-admin', 'read-only'],
  defaultRole: 'platform-admin',
  server: `https://${name}.k8s.example.com`,
}));

const VAULT_STATUS = {
  displayName: 'ada',
  entityId: 'demo',
  expiresAt: ago(-480),
  ttlSeconds: 480 * 60,
  renewable: true,
  canRenew: true,
  neverExpires: false,
  warning: false,
  expired: false,
};

/** Signs the demo's user in, as the round trip to GitHub or Google would. */
export function signIn(): void {
  state.signedIn = true;
}

const sources = () =>
  state.empty
    ? []
    : [
        { type: 'vault', label: 'Vault', status: 'ok', clusters: VAULT },
        {
          type: 'kubeconfig',
          label: 'laptop',
          status: 'ok',
          clusters: [
            { id: 'k:laptop/kind', name: 'kind-local', state: 'closed', server: 'https://127.0.0.1:6443' },
          ],
        },
      ];

const me = () => ({
  user: { id: 'u1', provider: 'github', email: 'ada@example.com', name: 'Ada Lovelace' },
  csrfToken: 'demo',
  settings: state.settings,
  maintenanceBanner: '',
  features: {
    kubeconfig: true,
    fileBrowser: true,
    nodeShell: true,
    vault: true,
    helmVersion: 4,
    modules: {},
  },
  limits: {
    fileTransferBytes: 50 * 1024 * 1024,
    logsHistoryMaxLines: 5000,
    logsLiveBufferLines: 5000,
    vaultExpiryWarningSeconds: 1800,
  },
  vault: null,
  keyId: 'demo',
});

const meta = (o: K8sObject) => o.metadata as { name: string; namespace?: string; resourceVersion: string };
const find = (resource: string, name: string, namespace: string) =>
  objects[resource]?.find((o) => meta(o).name === name && (meta(o).namespace ?? '') === namespace);

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const NOT_FOUND = () => new Refused(404, 'not_found', 'Not found.');

const DEMO_ONLY = () =>
  new Refused(400, 'invalid', 'This is a demo on made-up data: nothing is created or changed here.');

function act(body: {
  action: string;
  target: { resource: string; name: string; namespace?: string };
  params?: Record<string, unknown>;
}) {
  const o = find(body.target.resource, body.target.name, body.target.namespace ?? '');
  if (!o) throw NOT_FOUND();
  const spec = (o.spec ?? {}) as Record<string, unknown>;
  const set = (patch: Record<string, unknown>) =>
    changed('MODIFIED', body.target.resource, { ...o, spec: { ...spec, ...patch } });
  if (body.action === 'delete' || body.action === 'evict') changed('DELETED', body.target.resource, o);
  else if (body.action === 'scale') {
    const n = body.params?.replicas;
    const status = {
      ...(o.status as object),
      replicas: n,
      readyReplicas: n,
      updatedReplicas: n,
      availableReplicas: n,
    };
    changed('MODIFIED', body.target.resource, { ...o, spec: { ...spec, replicas: n }, status });
  } else if (body.action === 'cordon') set({ unschedulable: true });
  else if (body.action === 'uncordon') set({ unschedulable: false });
  else if (body.action === 'cronjobSuspend') set({ suspend: true });
  else if (body.action === 'cronjobResume') set({ suspend: false });
  return {};
}

const wave = (base: number, spread: number) =>
  Array.from({ length: 61 }, (_, i) => [
    Math.round(Date.parse(ago(60 - i)) / 1000),
    base + spread * Math.sin(i / 7) + (spread / 3) * Math.sin(i * 1.7),
  ]);

const manifest = (replicas: number, tag: string) =>
  `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: storefront\n  namespace: shop\nspec:\n  replicas: ${replicas}\n  template:\n    spec:\n      containers:\n        - name: web\n          image: registry.example.com/shop/web:${tag}\n`;

function helm(method: string, path: string): unknown {
  if (path === 'releases') return { releases };
  if (path === 'repositories' && method === 'GET')
    return {
      repositories: [
        { name: 'platform', url: 'https://charts.example.com', scope: 'org', hasAuth: true },
        { name: 'grafana', url: 'https://grafana.github.io/helm-charts', scope: 'session', hasAuth: false },
      ],
    };
  if (path === 'preview')
    return { currentManifest: manifest(4, '4.12.0'), newManifest: manifest(6, '4.13.0') };
  if (path.endsWith('/values/reveal'))
    return {
      userValues: 'replicas: 4\nimage:\n  tag: 4.12.0\n',
      computedValues:
        'replicas: 4\nimage:\n  repository: registry.example.com/shop/web\n  tag: 4.12.0\nservice:\n  port: 80\n',
    };
  const [, ns, name] = path.split('/');
  const r = releases.find((x) => x.namespace === ns && x.name === name);
  if (method !== 'GET') throw DEMO_ONLY();
  if (!r) throw NOT_FOUND();
  return {
    ...r,
    manifest: manifest(4, '4.12.0'),
    notes: `${r.name} is installed.\nOpen https://shop.example.com to see it.\n`,
    hooks: [{ name: `${r.name}-smoke-test`, kind: 'Pod', events: ['test'] }],
    history: Array.from({ length: Math.min(r.revision, 5) }, (_, i) => ({
      revision: r.revision - i,
      status: i === 0 ? r.status : 'superseded',
      chartVersion: i < 2 ? r.chartVersion : '2.1.3',
      description:
        i === 0 && r.status === 'failed' ? 'Upgrade "ledger" failed: timed out' : 'Upgrade complete',
      updated: ago(60 * 24 * (2 + i * 6)),
    })),
    valuesHidden: true,
  };
}

function inCluster(method: string, path: string, query: URLSearchParams, body: unknown): unknown {
  if (path === 'discovery') return { serverVersion: 'v1.35.2', resources: served };
  if (path === 'modules') return { modules };
  if (path === 'access')
    return { results: (body as { checks: unknown[] }).checks.map(() => ({ allowed: true })) };
  if (path === 'actions') return act(body as Parameters<typeof act>[0]);
  if (path === 'metrics/pods')
    return {
      available: true,
      items: usage.filter((u) => !query.get('namespace') || u.namespace === query.get('namespace')),
    };
  if (path === 'metrics/nodes')
    return {
      available: true,
      items: nodeNames.map((name, i) => ({
        name,
        cpuMillicores: [1460, 2310, 3900, 6700, 240][i],
        memoryBytes: [7.1, 11.9, 17.4, 9.8, 1.2].map((g) => g * 2 ** 30)[i],
      })),
    };
  if (path === 'metrics/history')
    return {
      available: true,
      series: [
        { metric: 'cpu', points: wave(0.18, 0.05) },
        { metric: 'memory', points: wave(3.2e8, 2e7) },
      ],
    };
  if (path === 'flux/inventory') return { entries: inventory[query.get('name') ?? ''] ?? [] };
  if (path === 'secrets/reveal') {
    const b = body as { name: string; namespace: string; keys?: string[] };
    const data = (find('secrets', b.name, b.namespace)?.data ?? {}) as Record<string, string>;
    return { data: Object.fromEntries(Object.entries(data).filter(([k]) => !b.keys || b.keys.includes(k))) };
  }
  if (path === 'secrets/certificates')
    return {
      certificates: [
        {
          key: 'tls.crt',
          index: 0,
          subject: 'CN=shop.example.com',
          issuer: 'CN=Example Intermediate CA',
          serial: '04:9a:1c:77',
          notBefore: ago(29 * 1440),
          notAfter: ago(-9 * 1440),
          dnsNames: ['shop.example.com', 'www.shop.example.com'],
          isCA: false,
          expiresInSeconds: 9 * 86_400,
        },
        {
          key: 'tls.crt',
          index: 1,
          subject: 'CN=Example Intermediate CA',
          issuer: 'CN=Example Root CA',
          serial: '01:77:e2:0b',
          notBefore: ago(400 * 1440),
          notAfter: ago(-1400 * 1440),
          dnsNames: [],
          isCA: true,
          expiresInSeconds: 1400 * 86_400,
        },
      ],
    };
  if (path === 'logs/downloads') return undefined;
  if (path.startsWith('helm/')) return helm(method, path.slice(5));
  const [kind, , , resource = '', name] = path.split('/').map(decodeURIComponent);
  if (kind === 'resources' && method === 'GET') {
    if (name === undefined) return { items: objects[resource] ?? [] };
    const o = find(resource, name, query.get('namespace') ?? '');
    if (o) return o;
  }
  if (method === 'PUT' && kind === 'resources' && name !== undefined) {
    const live = find(resource, name, query.get('namespace') ?? '');
    if (!live) throw NOT_FOUND();
    if (query.get('dryRun') === 'true') return { live, result: body };
    const saved = body as K8sObject;
    changed('MODIFIED', resource, saved);
    return saved;
  }
  if (method !== 'GET') throw DEMO_ONLY();
  throw NOT_FOUND();
}

function answer(method: string, url: URL, body: unknown): unknown {
  const path = url.pathname.replace('/api/v1/', '');
  if (path === 'auth/providers') return { providers: ['github', 'google'] };
  if (path === 'status') return { vault: { configured: true, reachable: true, since: null } };
  if (path === 'auth/logout') {
    state.signedIn = false;
    return undefined;
  }
  if (!state.signedIn) throw new Refused(401, 'unauthenticated', 'Sign in.');
  if (path === 'me') return me();
  if (path === 'credentials/vault') {
    state.empty = false;
    return { sealed: 'demo', vault: VAULT_STATUS };
  }
  if (path === 'clusters') return { sources: sources() };
  if (path === 'jobs') return { jobs: state.empty ? [] : jobs };
  if (path === 'settings') {
    if (method === 'PUT') state.settings = body as typeof state.settings;
    return state.settings;
  }
  const inside = /^clusters\/([^/]+)\/(.*)$/.exec(path);
  if (inside?.[2] === 'open') {
    state.open.add(decodeURIComponent(inside[1] ?? ''));
    return { state: 'open' };
  }
  if (inside) return inCluster(method, inside[2] ?? '', url.searchParams, body);
  throw method === 'GET' ? NOT_FOUND() : DEMO_ONLY();
}

/** The demo's fetch, for createClient. */
export function demoFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const result = answer(init?.method ?? 'GET', new URL(input, 'http://demo'), body);
    return Promise.resolve(
      new Response(result === undefined ? null : JSON.stringify(result), {
        status: result === undefined ? 204 : 200,
      }),
    );
  } catch (e) {
    const { status, code, message } = e instanceof Refused ? e : new Refused(500, 'internal', String(e));
    return Promise.resolve(new Response(JSON.stringify({ error: { code, message } }), { status }));
  }
}
