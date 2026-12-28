import { expect, test } from 'vitest';
import { textWidth } from './textWidth';

test('an empty text takes no room', () => {
  expect(textWidth('')).toBe(0);
});

test('wide letters take more room than narrow ones', () => {
  expect(textWidth('MMMM')).toBeGreaterThan(textWidth('iiii') * 3);
});

test('a character that was not measured counts as a full square', () => {
  expect(textWidth('漢')).toBe(14);
});
