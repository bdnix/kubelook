import { useEffect, useState } from 'react';

/**
 * The open state of a menu or a pop-up list. Mantine closes one on Escape only while the focus is inside it, and the
 * focus moves in a moment after it opens. An Escape pressed before that would go to what is behind it, such as the
 * drawer. This closes the pop-up on that Escape too, and lets nothing else see the key.
 */
export function usePopup(startsOpen = false, onOpen?: () => void) {
  const [opened, setOpened] = useState(startsOpen);
  const onChange = (open: boolean) => {
    if (open) onOpen?.();
    setOpened(open);
  };
  useEffect(() => {
    if (!opened) return;
    const onKey = (e: KeyboardEvent) => {
      const inside = e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"]');
      if (e.key !== 'Escape' || inside) return;
      e.stopPropagation();
      setOpened(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [opened]);
  return { opened, onChange };
}
