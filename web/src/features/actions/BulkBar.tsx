import '../filter/filter.css';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';
import { bulkName } from '../jobs/offers';
import { useStartJob } from '../jobs/useJobs';
import { BulkConfirm, bulkVerb, type BulkAction, type LabelParams } from './BulkConfirm';
import type { Clipboard } from './ConfirmDialog';

export const MAX_BULK = 500;

const WORKLOADS = ['Deployment', 'StatefulSet', 'DaemonSet'];

/** The bulk actions that make sense for a kind, in the order of the bar. */
export function bulkActionsFor(group: string, kind: string): BulkAction[] {
  if (group === '' && kind === 'Node') return ['cordon', 'uncordon', 'drain', 'label', 'delete'];
  if (group === 'apps' && WORKLOADS.includes(kind)) return ['restart', 'label', 'delete'];
  return ['label', 'delete'];
}

const LABELS: Partial<Record<BulkAction, string>> = { label: 'Label…', drain: 'Drain…' };

export interface BulkBarProps {
  cluster: string;
  group: string;
  version: string;
  resource: string;
  kind: string;
  /** The selected objects. */
  objects: K8sObject[];
  /** Called after the job has been started. */
  onDone?: () => void;
  clipboard?: Clipboard;
}

/** Appears above a list while rows are selected: one button per action valid for the kind. */
export function BulkBar({
  cluster,
  group,
  version,
  resource,
  kind,
  objects,
  onDone,
  clipboard,
}: BulkBarProps) {
  const { start: startJob, busy, error, reset } = useStartJob();
  const [active, setActive] = useState<BulkAction>();
  if (objects.length === 0) return null;

  const tooMany = objects.length > MAX_BULK;
  const names = objects.map((o) => {
    const ns = getString(o, 'metadata.namespace');
    const name = getString(o, 'metadata.name');
    return ns ? `${ns}/${name}` : name;
  });

  const close = () => {
    setActive(undefined);
    reset();
  };
  const start = async (action: BulkAction, params: LabelParams | undefined) => {
    const targets = objects.map((o) => ({
      group: group === '' ? 'core' : group,
      version,
      resource,
      namespace: getString(o, 'metadata.namespace'),
      name: getString(o, 'metadata.name'),
    }));
    const target = { name: bulkName(action, targets.length) };
    if (!(await startJob({ cluster, type: 'bulk', target, params: { action, targets, params } }))) return;
    close();
    onDone?.();
  };

  return (
    <div role="toolbar" aria-label="Bulk actions" className="bulk-bar">
      <span>{`${objects.length} selected`}</span>
      {bulkActionsFor(group, kind).map((a) => (
        <Button key={a} disabled={tooMany} onClick={() => setActive(a)}>
          {LABELS[a] ?? bulkVerb(a)}
        </Button>
      ))}
      {tooMany && <span role="status">{`Select at most ${MAX_BULK} objects.`}</span>}
      {active && (
        <BulkConfirm
          action={active}
          names={names}
          kind={kind}
          busy={busy}
          error={error}
          onConfirm={(params) => void start(active, params)}
          onCancel={close}
          clipboard={clipboard}
        />
      )}
    </div>
  );
}
