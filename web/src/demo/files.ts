// The files of the demo's containers.
import { bytesToBase64, encodeUtf8 } from '../lib/bytes';
import { ago } from './data';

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

/** Answers a request of the file browser; undefined for what the demo does not do. */
export function files(method: string, what: string, query: URLSearchParams, body: unknown): unknown {
  const path = (query.get('path') ?? '').replace(/(.)\/$/, '$1');
  if (method === 'GET' && what === '')
    return {
      skipped: 0,
      entries: (FILES[path] ?? []).map(([name, type, size]) => ({
        name,
        type,
        size,
        mode: type === 'dir' ? 'drwxr-xr-x' : '-rw-r--r--',
        modified: ago(3000).slice(0, 16).replace('T', ' '),
        ...(type === 'link' && { target: '/app/v4.12.0' }),
      })),
    };
  if (method === 'GET' && what === '/content') {
    const text = texts.get(path) ?? TEXT;
    return { data: bytesToBase64(encodeUtf8(text)), binary: false, truncated: false, stat: stat(text) };
  }
  if (method === 'PUT' && what === '/content') {
    texts.set(path, String(body));
    return { stat: stat(String(body)) };
  }
  return undefined;
}
