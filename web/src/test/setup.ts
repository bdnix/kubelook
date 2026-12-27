import { configure } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { installMatchMedia } from './media';

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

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
