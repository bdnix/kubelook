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
});
