import { useCallback, useRef, useState } from 'react';

/** Whether an element can be seen: pass the returned ref to it. True where the browser cannot tell. */
export function useOnScreen(): [ref: (el: Element | null) => void, onScreen: boolean] {
  const [onScreen, setOnScreen] = useState(true);
  const observer = useRef<IntersectionObserver | undefined>(undefined);
  const ref = useCallback((el: Element | null) => {
    observer.current?.disconnect();
    observer.current = undefined;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    observer.current = new IntersectionObserver((seen) => setOnScreen(seen.at(-1)?.isIntersecting ?? true));
    observer.current.observe(el);
  }, []);
  return [ref, onScreen];
}
