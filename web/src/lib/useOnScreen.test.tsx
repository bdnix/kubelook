import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { useOnScreen } from './useOnScreen';

function Probe() {
  const [ref, onScreen] = useOnScreen();
  return <p ref={ref}>{onScreen ? 'seen' : 'not seen'}</p>;
}

describe('useOnScreen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the element', () => {
    let tell: (seen: { isIntersecting: boolean }[]) => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(fn: typeof tell) {
          tell = fn;
        }
        observe = vi.fn();
        disconnect = disconnect;
      },
    );
    const { unmount } = render(<Probe />);
    act(() => tell([{ isIntersecting: true }, { isIntersecting: false }]));
    expect(screen.getByText('not seen')).toBeInTheDocument();
    act(() => tell([{ isIntersecting: true }]));
    expect(screen.getByText('seen')).toBeInTheDocument();
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('takes everything for seen where the browser cannot tell', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<Probe />);
    expect(screen.getByText('seen')).toBeInTheDocument();
  });
});
