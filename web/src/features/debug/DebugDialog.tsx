import { Dialog, DialogActions, DialogBody } from '../../components/Dialog';
import { Select } from '../../components/Select';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/context';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { getArray, getString } from '../../lib/path';
import { shellTab, useDock } from '../../state/dock';
import type { K8sObject } from '../../state/live';

export const PROFILES = ['general', 'baseline', 'restricted', 'netadmin', 'sysadmin'] as const;

let serial = 0;

/** Adds an ephemeral debug container to a pod (or reuses a running one) and opens a shell in it. */
export function DebugDialog({
  cluster,
  pod,
  onClose,
}: {
  cluster: string;
  pod: K8sObject;
  onClose: () => void;
}) {
  const api = useApi();
  const open = useDock().open;
  const name = getString(pod, 'metadata.name');
  const namespace = getString(pod, 'metadata.namespace');
  const containers = [...getArray(pod, 'spec.containers'), ...getArray(pod, 'spec.initContainers')]
    .map((c) => getString(c, 'name'))
    .filter((n) => n !== '');
  const [profile, setProfile] = useState<string>('general');
  const [target, setTarget] = useState(containers[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.post<{ container: string; reused: boolean }>(
        `/clusters/${encodeURIComponent(cluster)}/debug/pod`,
        {
          namespace,
          pod: name,
          target,
          profile,
        },
      );
      open(shellTab({ cluster, namespace, pod: name, container: r.container }, ++serial));
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Debug ${name}`} onClose={onClose}>
      <DialogBody>
        <p>
          A debug container stays in the pod until the pod is deleted. Kubernetes doesn&apos;t allow removing
          it.
        </p>
        <Select label="Profile" value={profile} onChange={setProfile} options={PROFILES} />
        {containers.length > 1 && (
          <Select label="Target container" value={target} onChange={setTarget} options={containers} />
        )}
        <ErrorText message={error} />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={() => void start()} disabled={busy}>
            Add debug container
          </Button>
        </DialogActions>
      </DialogBody>
    </Dialog>
  );
}
