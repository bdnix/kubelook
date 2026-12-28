import type { Severity } from '../../kinds/types';

/** How a Helm release status reads: deployed is healthy, failed is failing, a pending one is still at work. */
export function releaseSeverity(status: string): Severity {
  if (status === 'deployed') return 'ok';
  if (status === 'failed') return 'error';
  if (status.startsWith('pending') || status === 'uninstalling') return 'warning';
  return 'unknown';
}
