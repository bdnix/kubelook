// The demo's live connection: lists, logs, shells, files and the resource map, answered in the browser.
import { getString } from '../lib/path';
import { bytesToBase64, encodeUtf8 } from '../lib/bytes';
import type { K8sObject } from '../state/live';
import type { WebSocketLike } from '../ws/socket';
import { ago, objects } from './data';

type Send = (ch: number, t: string, d?: unknown) => void;
interface Watch {
  ch: number;
  resource: string;
  namespace: string;
  send: Send;
}
const watches = new Set<Watch>();
const b64 = (s: string) => bytesToBase64(encodeUtf8(s));

/** Changes an object of the demo and tells the open lists. */
export function changed(type: 'MODIFIED' | 'DELETED', resource: string, object: K8sObject): void {
  const uid = getString(object, 'metadata.uid');
  const list = objects[resource] ?? [];
  objects[resource] =
    type === 'DELETED'
      ? list.filter((o) => getString(o, 'metadata.uid') !== uid)
      : list.map((o) => (getString(o, 'metadata.uid') === uid ? object : o));
  for (const w of watches)
    if (
      w.resource === resource &&
      (w.namespace === '' || w.namespace === getString(object, 'metadata.namespace'))
    )
      w.send(w.ch, 'event', { type, object });
}

/** The screenshot tests open the page with ?still: no new log lines arrive. */
const STILL = new URLSearchParams(window.location.search).has('still');

const MESSAGES: [level: string, msg: string, extra: Record<string, unknown>][] = [
  ['info', 'request completed', { method: 'GET', path: '/products/2417', status: 200, ms: 14 }],
  ['info', 'request completed', { method: 'POST', path: '/orders', status: 201, ms: 31 }],
  ['debug', 'cache hit', { key: 'product:2417' }],
  ['warn', 'slow query', { table: 'inventory', ms: 812 }],
  ['info', 'request completed', { method: 'GET', path: '/search?q=lamp', status: 200, ms: 58 }],
  ['error', 'recommendations unavailable, using the fallback', { upstream: 'recommendations', attempt: 3 }],
];
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const [level, msg, extra] = MESSAGES[(i * 5 + (i >> 2)) % MESSAGES.length] ?? ['info', '', {}];
    return { ts: ago((count - i) / 6), text: JSON.stringify({ level, msg, ...extra }) };
  });

const FILES: Record<string, [name: string, type: string, size: number][]> = {
  '/': [
    ['app', 'dir', 0],
    ['data', 'dir', 0],
    ['etc', 'dir', 0],
    ['tmp', 'dir', 0],
    ['entrypoint.sh', 'file', 412],
  ],
  '/data': [['hello.txt', 'file', 23]],
  '/app': [
    ['config', 'dir', 0],
    ['server.js', 'file', 18_304],
    ['package.json', 'file', 1206],
    ['current', 'link', 11],
  ],
};
const HELLO = '/data/hello.txt';
/** What the text files hold; the demo keeps what is saved until the page is closed. */
const texts = new Map([[HELLO, 'Hello from the worker.\n']]);
const stat = (text: string) => ({
  size: text.length,
  modified: `${ago(3000).slice(0, 16).replace('T', ' ')}`,
});
const TEXT =
  '#!/bin/sh\nset -eu\n\n# Wait for the configuration, then start the server.\nuntil [ -f /app/config/config.yaml ]; do sleep 1; done\nexec node /app/server.js\n';

/** The part of the map that a node belongs to: everything joined to it, however far. */
function around(map: ReturnType<typeof graph>, focus: string): ReturnType<typeof graph> {
  const part = new Set([focus]);
  for (let size = 0; size !== part.size;) {
    size = part.size;
    for (const e of map.edges)
      if (part.has(e.from) || part.has(e.to)) {
        part.add(e.from);
        part.add(e.to);
      }
  }
  return {
    ...map,
    nodes: map.nodes.filter((n) => part.has(n.id)),
    edges: map.edges.filter((e) => part.has(e.from)),
  };
}

function graph(namespaces: string[]) {
  const inScope = (o: K8sObject) =>
    namespaces.length === 0
      ? getString(o, 'metadata.namespace') === 'shop'
      : namespaces.includes(getString(o, 'metadata.namespace'));
  const id = (kind: string, o: K8sObject) =>
    `${kind}/${getString(o, 'metadata.namespace')}/${getString(o, 'metadata.name')}`;
  const nodes: (K8sObject & { id: string })[] = [];
  const edges: { from: string; to: string; type: string }[] = [];
  for (const [resource, group] of [
    ['ingresses', 'networking.k8s.io'],
    ['services', ''],
    ['deployments', 'apps'],
    ['pods', ''],
  ] as const)
    for (const o of (objects[resource] ?? []).filter(inScope)) {
      const kind = String(o.kind);
      const app = getString(o, 'metadata.name');
      nodes.push({
        id: id(kind, o),
        group,
        kind,
        namespace: getString(o, 'metadata.namespace'),
        name: app,
        ...(kind === 'Pod' && {
          status: (o.status as { containerStatuses?: { ready: boolean }[] }).containerStatuses?.every(
            (c) => c.ready,
          )
            ? 'Running'
            : 'Failed',
        }),
      });
      if (kind === 'Service' || kind === 'Deployment')
        for (const p of (objects.pods ?? []).filter(
          (x) => inScope(x) && getString(x, 'metadata.name').startsWith(`${app}-`),
        ))
          edges.push({ from: id(kind, o), to: id('Pod', p), type: kind === 'Service' ? 'selects' : 'owns' });
      if (kind === 'Ingress')
        edges.push({
          from: id(kind, o),
          to: `Service/${getString(o, 'metadata.namespace')}/web`,
          type: 'routes',
        });
    }
  return { nodes, edges, omittedKinds: [], leftOutNamespaces: [] };
}

interface Focus {
  kind: string;
  namespace: string;
  name: string;
}
const mapFor = (namespaces: string[], focus: Focus | undefined) =>
  focus ? around(graph(namespaces), `${focus.kind}/${focus.namespace}/${focus.name}`) : graph(namespaces);

/** Stands in for the browser's WebSocket. */
export class DemoSocket implements WebSocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  private readonly timers = new Map<number, ReturnType<typeof setInterval>>();
  private readonly shells = new Map<number, string>();

  constructor() {
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }

  private readonly reply: Send = (ch, t, d) => {
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ ch, t, d }) }), 0);
  };

  close(): void {
    for (const t of this.timers.values()) clearInterval(t);
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }

  send(raw: string): void {
    const { op, ch, d = {} } = JSON.parse(raw) as { op: string; ch: number; d?: Record<string, unknown> };
    const reply = this.reply;
    const text = (key: string) => (typeof d[key] === 'string' ? d[key] : '');
    switch (op) {
      case 'watch.open': {
        const watch = { ch, resource: text('resource'), namespace: text('namespace'), send: reply };
        watches.add(watch);
        const wanted = text('fieldSelector')
          .split(',')
          .filter((s) => s !== '')
          .map((s) => s.split('='));
        reply(ch, 'opened');
        reply(ch, 'snapshot', {
          more: false,
          resourceVersion: '84211',
          items: (objects[watch.resource] ?? []).filter(
            (o) =>
              (watch.namespace === '' || getString(o, 'metadata.namespace') === watch.namespace) &&
              wanted.every(([path = '', value]) => getString(o, path) === value),
          ),
        });
        return;
      }
      case 'map.open':
        reply(ch, 'opened');
        reply(ch, 'graph', mapFor(d.namespaces as string[], d.focus as Focus | undefined));
        return;
      case 'logs.open': {
        reply(ch, 'opened');
        reply(ch, 'lines', { lines: lines(Math.min(Number(d.tailLines ?? 200), 200)) });
        if (STILL) return;
        let n = 0;
        this.timers.set(
          ch,
          setInterval(() => {
            const [level, msg, extra] = MESSAGES[n++ % MESSAGES.length] ?? ['info', '', {}];
            reply(ch, 'lines', {
              lines: [{ ts: new Date().toISOString(), text: JSON.stringify({ level, msg, ...extra }) }],
            });
          }, 2000),
        );
        return;
      }
      case 'exec.open':
        this.shells.set(ch, '');
        reply(ch, 'opened', { shell: '/bin/sh' });
        reply(ch, 'out', { data: b64('This is a demo shell. Try: ls, id, exit\r\n/app $ ') });
        return;
      case 'exec.stdin':
        this.type(ch, atob(text('data')));
        return;
      case 'file.open':
        reply(ch, 'opened');
        return;
      case 'file.list': {
        const path = text('path').replace(/(.)\/$/, '$1');
        reply(ch, 'list', {
          rid: d.rid,
          skipped: 0,
          entries: (FILES[path] ?? []).map(([name, type, size]) => ({
            name,
            type,
            size,
            mode: type === 'dir' ? 'drwxr-xr-x' : '-rw-r--r--',
            modified: ago(3000).slice(0, 16).replace('T', ' '),
            ...(type === 'link' && { target: '/app/v4.12.0' }),
          })),
        });
        return;
      }
      case 'file.read':
        reply(ch, 'content', {
          rid: d.rid,
          data: b64(texts.get(text('path')) ?? TEXT),
          binary: false,
          truncated: false,
          stat: stat(texts.get(text('path')) ?? TEXT),
        });
        return;
      case 'file.save':
        texts.set(text('path'), atob(text('data')));
        reply(ch, 'saved', { rid: d.rid, stat: stat(atob(text('data'))) });
        return;
      default:
        if (op.startsWith('file.'))
          reply(ch, 'error', {
            rid: d.rid,
            code: 'invalid',
            message: 'This is a demo: files are not changed.',
          });
        if (op.endsWith('close')) {
          clearInterval(this.timers.get(ch));
          for (const w of watches) if (w.ch === ch && w.send === reply) watches.delete(w);
        }
    }
  }

  /** A few commands for the demo shell. */
  private type(ch: number, input: string): void {
    for (const c of input) {
      const line = this.shells.get(ch) ?? '';
      if (c !== '\r' && c !== '\n') {
        this.shells.set(ch, line + c);
        this.reply(ch, 'out', { data: b64(c) });
        continue;
      }
      this.shells.set(ch, '');
      if (line.trim() === 'exit') {
        this.reply(ch, 'exit', { code: 0 });
        return;
      }
      const out =
        line.trim() === 'ls'
          ? 'config  current  package.json  server.js\r\n'
          : line.trim() === 'ls /data'
            ? 'hello.txt\r\n'
            : line.trim() === 'id'
              ? 'uid=1000(node) gid=1000(node)\r\n'
              : line.trim()
                ? `sh: ${line.trim()}: not in this demo\r\n`
                : '';
      this.reply(ch, 'out', { data: b64(`\r\n${out}/app $ `) });
    }
  }
}
