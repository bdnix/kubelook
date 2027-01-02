import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../../api/client';
import { encodeUtf8 } from '../../lib/bytes';
import { jsonResponse, makeWrapper } from '../../test/render';
import { FileError, useFiles, type FileTarget } from './useFiles';

const target: FileTarget = { cluster: 'v:prod', namespace: 'ns', pod: 'web-1', container: 'app' };
const stat = { size: 2, modified: '2026-11-14T10:00:00Z' };

function setup(answer: () => Response) {
  const fetch = vi.fn((url: string, init?: RequestInit) =>
    Promise.resolve(answer()).then((r) => (void [url, init], r)),
  );
  const { result } = renderHook(() => useFiles(target), { wrapper: makeWrapper(createClient({ fetch })) });
  const last = () => {
    const [url, init] = fetch.mock.calls.at(-1) ?? ['', undefined];
    const at = new URL(url, 'http://x');
    const { namespace, pod, container, ...query } = Object.fromEntries(at.searchParams);
    expect({ namespace, pod, container }).toEqual({ namespace: 'ns', pod: 'web-1', container: 'app' });
    return { call: `${init?.method ?? 'GET'} ${at.pathname}`, query, body: init?.body };
  };
  return { files: result.current, last };
}
const FILES = '/api/v1/clusters/v%3Aprod/files';
const text = (b: unknown) => new TextDecoder().decode(new Uint8Array(b as Uint8Array));

describe('useFiles', () => {
  it('lists, reads and removes', async () => {
    const list = setup(() => jsonResponse({ entries: [], skipped: 1 }));
    await expect(list.files.list('/a b')).resolves.toEqual({ entries: [], skipped: 1 });
    expect(list.last()).toMatchObject({ call: `GET ${FILES}`, query: { path: '/a b' } });

    const read = setup(() => jsonResponse({ data: 'aGk=', binary: false, truncated: false, stat }));
    const content = await read.files.read('/x');
    expect(text(content.data)).toBe('hi');
    expect(content.stat).toEqual(stat);
    expect(read.last().call).toBe(`GET ${FILES}/content`);

    const gone = setup(() => jsonResponse({}));
    await gone.files.remove('/x', false);
    expect(gone.last()).toMatchObject({ call: `DELETE ${FILES}`, query: { path: '/x' } });
    await gone.files.remove('/d', true);
    expect(gone.last().query).toEqual({ path: '/d', recursive: 'true' });
  });

  it('saves the bytes as they are, with what the file was', async () => {
    const { files, last } = setup(() => jsonResponse({ stat }));
    await expect(files.save('/x', encodeUtf8('hé'), { size: 1, modified: 'm' })).resolves.toEqual(stat);
    expect(last()).toMatchObject({
      call: `PUT ${FILES}/content`,
      query: { path: '/x', expectSize: '1', expectModified: 'm' },
    });
    expect(text(last().body)).toBe('hé');
    await files.save('/new', encodeUtf8(''), undefined);
    expect(last().query).toEqual({ path: '/new' });
  });

  it('uploads a file by its name, and an archive without one', async () => {
    const { files, last } = setup(() => jsonResponse({}));
    await files.upload('/tmp', 'a.txt', encodeUtf8('x'));
    expect(last()).toMatchObject({ call: `POST ${FILES}/upload`, query: { path: '/tmp', name: 'a.txt' } });
    await files.upload('/tmp', undefined, encodeUtf8('tar'));
    expect(last().query).toEqual({ path: '/tmp' });
  });

  it('a download is checked first, then it is the address for the browser', async () => {
    const { files, last } = setup(() => jsonResponse({ name: 'logs.tar' }));
    const { url, name } = await files.download('/var/logs');
    expect(last().call).toBe(`GET ${FILES}/download/check`);
    expect(name).toBe('logs.tar');
    expect(url).toBe(`${FILES}/download?namespace=ns&pod=web-1&container=app&path=%2Fvar%2Flogs`);
  });

  it('a refusal has the code and the words of the server', async () => {
    const { files } = setup(() => jsonResponse({ error: { code: 'no_tar', message: 'No tar.' } }, 422));
    const error = await files.download('/d').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FileError);
    expect(error).toMatchObject({ code: 'no_tar', message: 'No tar.' });
  });
});
