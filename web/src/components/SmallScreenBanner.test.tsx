import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { SmallScreenBanner } from './SmallScreenBanner';

describe('SmallScreenBanner', () => {
  const media = (matches: boolean) => (query: string) =>
    ({
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList;

  it('asks for a desktop browser below 1024 px', () => {
    render(<SmallScreenBanner matchMedia={media(false)} />);
    expect(screen.getByRole('status')).toHaveTextContent('Kubelook is designed for desktop browsers.');
  });

  it('shows nothing on a wide screen', () => {
    render(<SmallScreenBanner matchMedia={media(true)} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('follows the screen width', () => {
    let listener: (() => void) | undefined;
    const mql = {
      matches: true,
      addEventListener: (_: string, fn: () => void) => (listener = fn),
      removeEventListener: vi.fn(),
    };
    render(<SmallScreenBanner matchMedia={() => mql as unknown as MediaQueryList} />);
    expect(screen.queryByRole('status')).toBeNull();
    mql.matches = false;
    act(() => listener?.());
    expect(screen.getByRole('status')).toHaveTextContent('Kubelook is designed for desktop browsers.');
  });
});
