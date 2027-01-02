import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { IconRefresh } from '@tabler/icons-react';
import { useSyncExternalStore } from 'react';
import { IconButton } from '../../components/Button';
import type { MetricsAnswer } from './useMetrics';

const two = (n: number) => String(n).padStart(2, '0');
const clockOf = (at: number) => {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};

/**
 * When the CPU and memory numbers on the page were read, and a button to read them again: they do not change by
 * themselves. Nothing in a cluster that has no such numbers.
 */
export function UsageRefresh({ cluster }: { cluster: string }) {
  const queries = useQueryClient();
  const queryKey = ['usage', cluster];
  const reading = useIsFetching({ queryKey }) > 0;
  // The oldest of the numbers that are shown.
  const readAt = useSyncExternalStore(
    (changed) => queries.getQueryCache().subscribe(changed),
    () => {
      const times = queries
        .getQueryCache()
        .findAll({ queryKey, type: 'active' })
        .filter((q) => (q.state.data as MetricsAnswer | undefined)?.available)
        .map((q) => q.state.dataUpdatedAt);
      return times.length > 0 ? Math.min(...times) : 0;
    },
  );
  if (readAt === 0) return null;
  return (
    <span className="kl-read-at">
      <span>{`CPU and memory of ${clockOf(readAt)}`}</span>
      <IconButton
        label="Read CPU and memory again"
        icon={<IconRefresh size={14} />}
        aria-busy={reading}
        disabled={reading}
        onClick={() => void queries.refetchQueries({ queryKey, type: 'active' })}
      />
    </span>
  );
}
