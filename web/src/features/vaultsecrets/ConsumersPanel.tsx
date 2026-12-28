import { Section } from '../../components/Page';
import { Dialog, DialogActions, DialogBody } from '../../components/Dialog';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { useAction } from '../actions/useAction';
import type { Consumer } from './consumers';

/** The workloads that use a Secret, and a button that restarts them all after a confirmation. */
export function ConsumersPanel({ cluster, consumers }: { cluster: string; consumers: Consumer[] }) {
  const { run, busy, error } = useAction(cluster);
  const [asking, setAsking] = useState(false);
  if (consumers.length === 0) return <p>No Deployment, StatefulSet or DaemonSet uses this Secret.</p>;
  const restart = async () => {
    for (const c of consumers) {
      const ok = await run('restart', {
        group: c.group,
        version: c.version,
        resource: c.resource,
        namespace: c.namespace,
        name: c.name,
      });
      if (!ok) return;
    }
    setAsking(false);
  };
  return (
    <Section
      title="Consumers"
      level={3}
      actions={<Button onClick={() => setAsking(true)}>Restart consumers</Button>}
    >
      <ul className="kl-rows">
        {consumers.map((c) => (
          <li key={`${c.kind}/${c.name}`}>{`${c.kind} ${c.name}`}</li>
        ))}
      </ul>
      {asking && (
        <Dialog title={`Restart ${consumers.length} workloads`} onClose={() => setAsking(false)}>
          <DialogBody>
            <ul className="kl-rows">
              {consumers.map((c) => (
                <li key={`${c.kind}/${c.name}`}>{`${c.kind} ${c.name}`}</li>
              ))}
            </ul>
            <ErrorText message={error} />
            <DialogActions>
              <Button data-autofocus onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button kind="danger" disabled={busy} onClick={() => void restart()}>
                Restart
              </Button>
            </DialogActions>
          </DialogBody>
        </Dialog>
      )}
    </Section>
  );
}
