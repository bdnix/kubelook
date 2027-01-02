import { kubectlCommand } from '../editor/kubectlCommand';
import { EMPTY_DIR_NOTE } from './BulkConfirm';
import { ConfirmDialog, type Clipboard } from './ConfirmDialog';

/** Asks before a node is drained. */
export function DrainDialog({
  node,
  ...rest
}: {
  node: string;
  busy: boolean;
  error: string | undefined;
  onConfirm: () => void;
  onCancel: () => void;
  clipboard?: Clipboard;
}) {
  return (
    <ConfirmDialog
      title={`Drain Node ${node}?`}
      confirmLabel="Drain"
      destructive
      kubectl={kubectlCommand({ type: 'drain', name: node })}
      {...rest}
    >
      <p>The node is cordoned first, then its pods are evicted. It goes on when you close the page.</p>
      <p>{EMPTY_DIR_NOTE}</p>
    </ConfirmDialog>
  );
}
