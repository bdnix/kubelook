import { describe, expect, it } from 'vitest';
import { DIRECTIONS } from './directions';
import { contrast } from './theme';

// WCAG 2.2 AA for normal text: a status is shown as coloured text on the page and on a surface (cards, the drawer).
describe.each(Object.entries(DIRECTIONS))('the %s direction', (_, direction) => {
  describe.each(['light', 'dark'] as const)('status colours in the %s scheme', (scheme) => {
    it.each(Object.entries(direction.status[scheme]))(
      '%s reads at 4.5:1 or more on every surface',
      (_, colour) => {
        for (const surface of direction.surfaces[scheme])
          expect(contrast(colour, surface)).toBeGreaterThanOrEqual(4.5);
      },
    );
  });
});

describe('contrast', () => {
  it('is 21 for black on white and 1 for a colour on itself', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#0072c9', '#0072c9')).toBe(1);
  });
});
