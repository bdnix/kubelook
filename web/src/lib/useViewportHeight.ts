import { useEffect, useState, type RefObject } from 'react';

/** The height of a scroll area, followed as it changes; `fallback` until it is measured, `override` when given. */
export function useViewportHeight(
  ref: RefObject<HTMLElement | null>,
  override: number | undefined,
  fallback: number,
): number {
  const [measured, setMeasured] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (override !== undefined || !el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setMeasured(el.clientHeight || fallback));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, override, fallback]);
  return override ?? measured;
}
