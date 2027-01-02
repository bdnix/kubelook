import { useEffect, useRef, useState } from 'react';
import { useSocket } from '../ws/context';

/**
 * Hears that something in the cluster changed which is not a list of objects: the Helm releases, or what the API serves.
 * `onChange` is called for every change, and when changes may have been missed because the tab was not connected. Returns
 * false when the user has no right to watch, so what the page shows does not change by itself.
 */
export function useChanges(
  cluster: string,
  what: 'helm' | 'api',
  onChange: () => void,
  enabled = true,
): boolean {
  const socket = useSocket();
  const [refused, setRefused] = useState(false);
  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    let opened = false;
    setRefused(false);
    const channel = socket.open(
      'changes.open',
      { cluster, what },
      {
        onFrame: (type) => {
          if (type === 'changed' || (type === 'opened' && opened)) change.current();
          if (type === 'opened') opened = true;
          if (type === 'error') setRefused(true);
        },
      },
    );
    return () => channel.close();
  }, [socket, cluster, what, enabled]);
  return !refused;
}
