import { expect, test } from 'vitest';
import { limitOf, requestOf } from './podResources';

const pod = (...resources: object[]) => ({ spec: { containers: resources.map((r) => ({ resources: r })) } });

test('requests add up; a container without one counts as nothing', () => {
  expect(requestOf(pod({ requests: { cpu: '100m' } }, { requests: { cpu: '1' } }, {}), 'cpu')).toBeCloseTo(
    1.1,
  );
  expect(requestOf({}, 'memory')).toBe(0);
});

test('a pod has a limit only when all its containers have one', () => {
  expect(limitOf(pod({ limits: { memory: '1Mi' } }, { limits: { memory: '2Mi' } }), 'memory')).toBe(
    3 * 2 ** 20,
  );
  expect(limitOf(pod({ limits: { memory: '1Mi' } }, {}), 'memory')).toBeUndefined();
  expect(limitOf({}, 'memory')).toBeUndefined();
});
