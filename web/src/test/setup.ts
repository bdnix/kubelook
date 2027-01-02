import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { installMatchMedia } from './media';

/** Three are enough today: without any, 81 pieces of work were left over; after one, 2; after three, none. */
const TURNS = 10;

// Kept from here: a test may put fake timers in their place.
const { setTimeout: later } = globalThis;

/**
 * Closes what a test rendered (Vitest globals are off, so Testing Library cannot register its own cleanup), and lets what
 * is still under way finish: late data, React's queue, the browser's storage. After the last test of a file jsdom goes
 * away, and whatever runs then fails with "window is not defined", outside of any test. That work takes a number of turns
 * of the event loop, not a time, so counting turns is as safe on a busy machine.
 */
afterEach(async () => {
  cleanup();
  for (let turn = 0; turn < TURNS; turn++) await new Promise((done) => later(done, 0));
});

installMatchMedia();

// jsdom has no layout, so nothing ever changes its size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// The first test that shows a lazily loaded part (the editor, a page) waits for its import, which takes over a second,
// the default, on a busy machine. A test that waits for something that never comes still fails.
configure({ asyncUtilTimeout: 5000 });

// A page connects as soon as it is shown. A test that plays the server brings a socket of its own (makeSocket).
globalThis.WebSocket = class {
  readyState = 0;
  send() {}
  close() {}
} as unknown as typeof WebSocket;
