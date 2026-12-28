import { Select } from '../../components/Select';
import { Dialog, DialogActions, DialogBody } from '../../components/Dialog';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { Field } from '../../components/Field';

export interface Taint {
  key: string;
  value?: string;
  effect: string;
}

export const TAINT_EFFECTS = ['NoSchedule', 'PreferNoSchedule', 'NoExecute'];

export interface TaintDialogProps {
  nodeName: string;
  taints: Taint[];
  busy: boolean;
  error?: string;
  onAdd: (t: { key: string; value: string; effect: string }) => void;
  onRemove: (t: { key: string; effect: string }) => void;
  onClose: () => void;
}

const describe = (t: Taint) => `${t.key}${t.value ? `=${t.value}` : ''}:${t.effect}`;

/** Lists the taints of a node and adds or removes one. A key and effect that exist already are refused at once. */
export function TaintDialog({ nodeName, taints, busy, error, onAdd, onRemove, onClose }: TaintDialogProps) {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [effect, setEffect] = useState(TAINT_EFFECTS[0] as string);
  const duplicate = key !== '' && taints.some((t) => t.key === key && t.effect === effect);
  return (
    <Dialog title={`Taints of ${nodeName}`} onClose={() => onClose()}>
      <DialogBody>
        {taints.length === 0 ? (
          <p>This node has no taints.</p>
        ) : (
          <ul className="kl-rows">
            {taints.map((t) => (
              <li key={`${t.key}:${t.effect}`} className="kl-row">
                <span className="kl-grow">{describe(t)}</span>
                <Button
                  kind="subtle"
                  aria-label={`Remove ${describe(t)}`}
                  disabled={busy}
                  onClick={() => onRemove({ key: t.key, effect: t.effect })}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Field label="Key" value={key} onChange={(e) => setKey(e.target.value)} />
        <Field label="Value (optional)" value={value} onChange={(e) => setValue(e.target.value)} />
        <Select label="Effect" value={effect} onChange={setEffect} options={TAINT_EFFECTS} />
        {duplicate && <p role="status">The node already has this taint.</p>}
        <ErrorText message={error} />
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
          <Button
            kind="primary"
            disabled={busy || key.trim() === '' || duplicate}
            onClick={() => onAdd({ key: key.trim(), value, effect })}
          >
            Add taint
          </Button>
        </DialogActions>
      </DialogBody>
    </Dialog>
  );
}
