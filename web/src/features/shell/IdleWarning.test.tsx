import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity } from '../../state/activity';
import { renderApp } from '../../test/render';
import { IdleWarning } from './IdleWarning';

const MINUTE = 60_000;

function person() {
  let last = Date.now();
  const listeners = new Set<() => void>();
  const activity: Activity = {
    idleMs: () => Date.now() - last,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose: () => undefined,
  };
  return {
    activity,
    act: () => {
      last = Date.now();
      listeners.forEach((fn) => fn());
    },
    elsewhere: () => (last = Date.now()),
  };
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('IdleWarning', () => {
  it('counts down the last two minutes, and goes when the user does something', async () => {
    const p = person();
    renderApp(<IdleWarning idleSeconds={1800} activity={p.activity} />);
    await pass(28 * MINUTE - 1000);
    expect(screen.queryByRole('alert')).toBeNull();
    await pass(1000);
    expect(screen.getByRole('alert')).toHaveTextContent('You will be signed out in 2:00');
    await pass(55_000);
    expect(screen.getByRole('alert')).toHaveTextContent('in 1:05');
    act(() => p.act());
    expect(screen.queryByRole('alert')).toBeNull();
    await pass(27 * MINUTE);
    expect(screen.queryByRole('alert')).toBeNull();
    await pass(3 * MINUTE);
    expect(screen.getByRole('alert')).toHaveTextContent('Signing you out…');
  });

  it('goes when the user does something in another tab, and sleeps while it is not needed', async () => {
    const p = person();
    const idle = vi.spyOn(p.activity, 'idleMs');
    renderApp(<IdleWarning idleSeconds={1800} activity={p.activity} />);
    idle.mockClear();
    await pass(27 * MINUTE);
    expect(idle).not.toHaveBeenCalled();
    await pass(2 * MINUTE);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    p.elsewhere();
    await pass(1000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns for half of a short idle time', async () => {
    renderApp(<IdleWarning idleSeconds={60} activity={person().activity} />);
    await pass(29_000);
    expect(screen.queryByRole('alert')).toBeNull();
    await pass(1000);
    expect(screen.getByRole('alert')).toHaveTextContent('0:30');
  });
});
