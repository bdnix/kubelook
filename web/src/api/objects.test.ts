import { describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '../test/render';
import { createClient } from './client';
import { wholeObjects } from './objects';

const pods = { cluster: 'v:prod', group: '', version: 'v1', resource: 'pods' };
const pod = (uid: string, spec?: object) => ({
  metadata: { uid, name: uid, namespace: 'a' },
  ...(spec && { spec }),
});

describe('wholeObjects', () => {
  it('reads page after page until it has them all, and keeps the order of the rows', async () => {
    const pages: Record<string, unknown> = {
      'limit=500&namespace=a': { items: [pod('1', { n: 1 }), pod('2', { n: 2 })], continue: 'next' },
      'limit=500&namespace=a&continue=next': { items: [pod('3', { n: 3 })], continue: 'more' },
    };
    const fetch = vi.fn((url: string) => Promise.resolve(jsonResponse(pages[url.split('?')[1] ?? ''])));
    const rows = [pod('3'), pod('1')];
    await expect(wholeObjects(createClient({ fetch }), pods, ['a', 'b'], rows)).resolves.toEqual([
      pod('3', { n: 3 }),
      pod('1', { n: 1 }),
    ]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      Object.keys(pages).map((q) => `/api/v1/clusters/v%3Aprod/resources/core/v1/pods?${q}`),
    );
  });

  it('leaves out what is gone', async () => {
    const fetch = vi.fn(() => Promise.resolve(jsonResponse({ items: [pod('1', {})], continue: '' })));
    await expect(wholeObjects(createClient({ fetch }), pods, [''], [pod('1'), pod('2')])).resolves.toEqual([
      pod('1', {}),
    ]);
  });
});
