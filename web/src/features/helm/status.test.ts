import { expect, test } from 'vitest';
import { releaseSeverity } from './status';

test.each([
  ['deployed', 'ok'],
  ['failed', 'error'],
  ['pending-upgrade', 'warning'],
  ['uninstalling', 'warning'],
  ['superseded', 'unknown'],
])('a release that is %s reads as %s', (status, severity) => {
  expect(releaseSeverity(status)).toBe(severity);
});
