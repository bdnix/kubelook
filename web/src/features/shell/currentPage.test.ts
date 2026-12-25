import { describe, expect, it } from 'vitest';
import { currentPage, listPath } from './currentPage';

describe('currentPage', () => {
  it('decodes a cluster ID with a colon and a slash', () => {
    expect(currentPage('/c/k%3Aprod%2Fctx/apps/Deployment')).toMatchObject({
      cluster: 'k:prod/ctx',
      title: 'Deployments',
      to: '/c/k%3Aprod%2Fctx/apps/Deployment',
    });
  });

  it('does not take the namespace of an object for a kind', () => {
    expect(currentPage('/c/a/ns/shop/core/Pod/web')).toMatchObject({
      list: { group: 'core', kind: 'Pod' },
      object: 'web',
    });
  });

  it('survives a damaged address', () => {
    expect(currentPage('/c/%zz/core/Pod').cluster).toBe('%zz');
    expect(listPath('/%zz')).toBe('/%zz');
  });

  it('names the pages and modules it knows, and only the cluster for the rest', () => {
    expect(currentPage('/c/a/modules/keda')).toMatchObject({ title: 'KEDA', to: '/c/a/modules/keda' });
    expect(currentPage('/c/a/modules/nope')).toEqual({ cluster: 'a' });
    expect(currentPage('/c/a')).toMatchObject({ title: 'Overview', to: '/c/a' });
    expect(currentPage('/c/a/nope')).toEqual({ cluster: 'a' });
    expect(currentPage('/c/a/x/y/z/1/2/3/4')).toEqual({ cluster: 'a' });
  });
});
