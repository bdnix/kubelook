import { Dialog, DialogActions, DialogBody } from '../../components/Dialog';
import { useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { Field } from '../../components/Field';
import { YamlEditor } from '../editor/lazyEditors';
import { useHelmJob, useRepositories } from './api';
import { ChartFields, chartRef, type ChartInput } from './ChartFields';
import { parseValues } from './values';

/** Installs a chart from a repository or an OCI reference as a job. */
export function InstallDialog({ cluster, onClose }: { cluster: string; onClose: () => void }) {
  const repos = useRepositories(cluster);
  const job = useHelmJob(cluster);
  const [chart, setChart] = useState<ChartInput>({ source: '', chart: '', version: '', oci: '' });
  const [namespace, setNamespace] = useState('');
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const values = parseValues(text);
  const reference = chartRef(chart);
  const ready = reference !== undefined && namespace !== '' && name !== '' && values.ok;
  return (
    <Dialog title="Install a chart" size={720} onClose={() => onClose()}>
      <DialogBody>
        <ChartFields value={chart} onChange={setChart} repositories={repos.data ?? []} />
        <Field label="Namespace" value={namespace} onChange={(e) => setNamespace(e.target.value)} />
        <Field label="Release name" value={name} onChange={(e) => setName(e.target.value)} />
        <h3 className="kl-label">Values (YAML)</h3>
        <YamlEditor label="Values (YAML)" value={text} onChange={setText} />
        <ErrorText message={values.ok ? job.error : values.error} />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            kind="primary"
            disabled={!ready || job.busy}
            onClick={() => {
              if (!reference || !values.ok) return;
              void job
                .start({ action: 'install', namespace, name, chart: reference, values: values.value })
                .then((ok) => ok && onClose());
            }}
          >
            Install
          </Button>
        </DialogActions>
      </DialogBody>
    </Dialog>
  );
}
