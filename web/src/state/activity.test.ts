import { describe, expect, it, vi } from 'vitest';
import { createActivity } from './activity';

function browser() {
  let now = 1_000_000;
  const items = new Map<string, string>();
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => void items.set(k, v)),
  };
  const tab = () => {
    const target = new EventTarget();
    return { target, activity: createActivity({ now: () => now, target, storage }) };
  };
  return { tab, storage, pass: (ms: number) => (now += ms) };
}

describe('createActivity', () => {
  it('counts from the last key, click, movement or scroll', () => {
    const { tab, pass } = browser();
    const { activity, target } = tab();
    for (const e of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart']) {
      pass(60_000);
      expect(activity.idleMs()).toBe(60_000);
      target.dispatchEvent(new Event(e));
      expect(activity.idleMs()).toBe(0);
    }
    pass(10);
    target.dispatchEvent(new Event('scroll')); // a log that follows scrolls by itself
    expect(activity.idleMs()).toBe(10);
  });

  it('what the user does in one tab counts in every tab, without a write at every movement', () => {
    const { tab, storage, pass } = browser();
    const [a, b] = [tab(), tab()];
    storage.setItem.mockClear();
    pass(60_000);
    for (let i = 0; i < 100; i++) a.target.dispatchEvent(new Event('pointermove'));
    expect(storage.setItem).toHaveBeenCalledOnce();
    expect(b.activity.idleMs()).toBe(0);
  });

  it('tells listeners until they leave, and stops listening in the end', () => {
    const { tab, pass } = browser();
    const { activity, target } = tab();
    const fn = vi.fn();
    const off = activity.subscribe(fn);
    target.dispatchEvent(new Event('keydown'));
    off();
    target.dispatchEvent(new Event('keydown'));
    expect(fn).toHaveBeenCalledOnce();
    activity.dispose();
    pass(1000);
    target.dispatchEvent(new Event('keydown'));
    expect(activity.idleMs()).toBe(1000);
  });

  it('works on its own when the storage does not, and ignores nonsense in it', () => {
    let now = 0;
    const broken = () => {
      throw new Error('blocked');
    };
    const alone = createActivity({
      now: () => now,
      target: new EventTarget(),
      storage: { getItem: broken, setItem: broken },
    });
    const nonsense = createActivity({
      now: () => now,
      target: new EventTarget(),
      storage: { getItem: () => 'x', setItem: () => undefined },
    });
    const future = createActivity({
      now: () => now,
      target: new EventTarget(),
      storage: { getItem: () => '99999999999999', setItem: () => undefined },
    });
    now = 5000;
    expect([alone.idleMs(), nonsense.idleMs(), future.idleMs()]).toEqual([5000, 5000, 0]);
  });
});
