import { DialogActions } from '../../components/Dialog';
import { Section } from '../../components/Page';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/context';
import { Button } from '../../components/Button';
import { toast } from '../../components/Toasts';
import { ErrorText } from '../../components/ErrorText';
import { splitDocuments } from '../../lib/yaml';
import { YamlEditor } from './lazyEditors';

interface ApplyResult {
  index: number;
  kind: string;
  namespace: string;
  name: string;
  action?: 'created' | 'updated';
  error?: string;
}

/** What was done, or in a dry run would be done, with one document. */
const describe = (r: ApplyResult, dryRun: boolean) =>
  `${r.kind} ${r.namespace ? `${r.namespace}/` : ''}${r.name}: ${dryRun ? 'would be ' : ''}${r.action ?? ''}`;

type Phase = 'idle' | 'running';

const TEMPLATE =
  'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: example\n  namespace: default\ndata:\n  key: value\n';

/**
 * Creates objects from YAML (several documents allowed). A dry run goes first; only when every document passes
 * is the real request sent. The result of each document is listed.
 */
export function CreateFromYaml({
  cluster,
  onCreated,
  initialText = TEMPLATE,
}: {
  cluster: string;
  /** Called when every document was created; what was done is in a notice then. */
  onCreated?: () => void;
  initialText?: string;
}) {
  const api = useApi();
  const [text, setText] = useState(initialText);
  const [phase, setPhase] = useState<Phase>('idle');
  const [results, setResults] = useState<ApplyResult[]>([]);
  const [dryRun, setDryRun] = useState(false);
  const [error, setError] = useState<string>();
  const documents = splitDocuments(text);

  const run = async (create: boolean) => {
    setPhase('running');
    setError(undefined);
    const path = `/clusters/${encodeURIComponent(cluster)}/apply`;
    try {
      let r = (await api.post<{ results: ApplyResult[] }>(path, { documents, dryRun: true })).results;
      let preview = true;
      if (create && r.every((x) => x.error === undefined)) {
        r = (await api.post<{ results: ApplyResult[] }>(path, { documents, dryRun: false })).results;
        preview = false;
      }
      setResults(r);
      setDryRun(preview);
      if (!preview && onCreated && r.every((x) => x.error === undefined)) {
        toast({ title: r.map((x) => describe(x, false)).join(', ') });
        onCreated();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setPhase('idle');
    }
  };

  const disabled = phase === 'running' || documents.length === 0;
  return (
    <Section card title="Create from YAML">
      <YamlEditor label="YAML to create" value={text} onChange={setText} />
      <ErrorText message={error} />
      <DialogActions>
        <Button onClick={() => void run(false)} disabled={disabled}>
          Preview
        </Button>
        <Button kind="primary" onClick={() => void run(true)} disabled={disabled}>
          Create
        </Button>
      </DialogActions>
      {results.length > 0 && (
        <ul className="kl-rows" aria-label="Results">
          {results.map((r) => (
            <li key={`${r.index}-${r.kind}-${r.name}`}>
              {r.error !== undefined
                ? `Document ${r.index + 1}${r.kind ? ` (${r.kind}${r.name ? ` ${r.name}` : ''})` : ''}: ${r.error}`
                : describe(r, dryRun)}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
