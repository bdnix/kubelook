// The demo's API with what the next design needs on top: usage over time for the whole cluster, and more objects.
import { demoFetch as answer } from '../api';
import { ago, nodeNames, usage } from '../data';
import './data';

export { signIn } from '../api';

export interface SeriesAnswer {
  available: boolean;
  series: { name: string; points: [number, number][] }[];
}

const POINTS = 90;

/** The same numbers for the same name, so that a page opened twice shows the same lines. */
function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** A line that wanders like a real workload and ends at `now`: a slow swing, noise and a few bursts. */
function line(name: string, now: number, minutes: number, calm: number): [number, number][] {
  const r = random(name);
  const [phase, speed] = [r() * 6, 0.05 + r() * 0.05];
  const bursts = Array.from({ length: 3 }, () => ({ at: r() * POINTS, high: (0.25 + r() * 0.5) * calm }));
  let drift = 0;
  const shape = Array.from({ length: POINTS }, (_, i) => {
    drift = drift * 0.86 + (r() - 0.5) * 0.22 * calm;
    const burst = bursts.reduce((sum, b) => sum + b.high * Math.exp(-(((i - b.at) / 3) ** 2)), 0);
    return Math.max(0.05, 1 + Math.sin(phase + i * speed) * 0.22 * calm + drift + burst);
  });
  const last = shape[POINTS - 1] ?? 1;
  return shape.map((v, i) => [
    Math.round(Date.parse(ago((minutes * (POINTS - 1 - i)) / (POINTS - 1))) / 1000),
    (v / last) * now,
  ]);
}

const NODE_CPU = [1.46, 2.31, 3.9, 6.7, 0.24];
const NODE_MEMORY = [7.1, 11.9, 17.4, 9.8, 1.2].map((g) => g * 2 ** 30);

function series(q: URLSearchParams): SeriesAnswer {
  const metric = q.get('metric') ?? 'cpu';
  const by = q.get('by') ?? 'namespace';
  const minutes = Number(q.get('minutes') ?? 60);
  const names = q.get('names')?.split(',');
  const calm = metric === 'memory' ? 0.25 : 1;
  const value = (u: (typeof usage)[number]) =>
    metric === 'cpu' ? u.cpuMillicores / 1000 : metric === 'memory' ? u.memoryBytes : u.cpuMillicores * 900;
  const now = new Map<string, number>();
  if (by === 'node')
    nodeNames.forEach((n, i) =>
      now.set(n, metric === 'cpu' ? (NODE_CPU[i] ?? 0) : metric === 'memory' ? (NODE_MEMORY[i] ?? 0) : 4e6),
    );
  else
    for (const u of usage) {
      if (q.get('namespace') && u.namespace !== q.get('namespace')) continue;
      const key = by === 'pod' ? u.name : u.namespace;
      now.set(key, (now.get(key) ?? 0) + value(u));
    }
  if (by === 'direction') {
    const total = [...usage].filter((u) => names?.includes(u.name)).reduce((s, u) => s + value(u), 0);
    return {
      available: true,
      series: [
        { name: 'Received', points: line(`in/${String(names)}`, total, minutes, 1) },
        { name: 'Sent', points: line(`out/${String(names)}`, total * 1.7, minutes, 1) },
      ],
    };
  }
  return {
    available: true,
    series: [...now]
      .filter(([n]) => by === 'direction' || !names || names.includes(n))
      .map(([name, v]) => ({
        name,
        points: line(`${metric}/${by}/${name}`, v, minutes, calm * (by === 'node' ? 0.35 : 1)),
      })),
  };
}

/** The role each cluster was opened with; the demo starts with prod open. */
const roles: Record<string, string> = { 'v:prod': 'platform-admin' };
const READS = ['get', 'list', 'watch'];

/** The read-only role may look at everything but Secrets, and change nothing. */
function access(body: { checks: { verb: string; resource: string }[] }) {
  return {
    results: body.checks.map((c) => ({ allowed: READS.includes(c.verb) && c.resource !== 'secrets' })),
  };
}

async function withRoles(response: Promise<Response>): Promise<Response> {
  const { sources } = (await (await response).json()) as { sources: { clusters: { id: string }[] }[] };
  const named = sources.map((s) => ({
    ...s,
    clusters: s.clusters.map((c) => ({ ...c, ...(roles[c.id] && { selectedRole: roles[c.id] }) })),
  }));
  return new Response(JSON.stringify({ sources: named }));
}

export function demoFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input, 'http://demo');
  const cluster = /^\/api\/v1\/clusters\/([^/]+)\/metrics\/(series|history)$/.exec(url.pathname);
  // kind-local stands for a cluster without Prometheus: it has numbers of this moment, and none of the past.
  if (cluster && decodeURIComponent(cluster[1] ?? '').startsWith('k:'))
    return Promise.resolve(new Response(JSON.stringify({ available: false, series: [] })));
  if (cluster?.[2] === 'series')
    return Promise.resolve(new Response(JSON.stringify(series(url.searchParams))));
  if (url.pathname === '/api/v1/clusters') return withRoles(answer(input, init));
  const inside = /^\/api\/v1\/clusters\/([^/]+)\/(open|access)$/.exec(url.pathname);
  if (inside && typeof init?.body === 'string') {
    const id = decodeURIComponent(inside[1] ?? '');
    const body = JSON.parse(init.body) as { role?: string; checks: { verb: string; resource: string }[] };
    if (inside[2] === 'open' && body.role) roles[id] = body.role;
    if (inside[2] === 'access' && roles[id] === 'read-only')
      return Promise.resolve(new Response(JSON.stringify(access(body))));
  }
  return answer(input, init);
}
