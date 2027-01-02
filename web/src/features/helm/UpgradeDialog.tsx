import { Section } from '../../components/Page';
import { Dialog, DialogActions, DialogBody } from '../../components/Dialog';
import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { ErrorText } from '../../components/ErrorText';
import { diffLines } from '../../lib/diff';
import { stringify } from 'yaml';
import { YamlEditor } from '../editor/lazyEditors';
import { SavePreview } from '../editor/SavePreview';
import { useHelmJob, usePreview, useRepositories, useRevealValues, type HelmRelease } from './api';
import { ChartFields, chartRef, type ChartInput } from './ChartFields';
import { parseValues } from './values';

/**
 * Upgrades a release with edited values. The values start as the release's own (read through the audited
 * endpoint); Confirm is enabled only after a preview that shows the values diff and the manifest diff, and
 * only for exactly the inputs that were previewed.
 */
export function UpgradeDialog({
  cluster,
  release,
  onClose,
}: {
  cluster: string;
  release: HelmRelease;
  onClose: () => void;
}) {
  const repos = useRepositories(cluster);
  const reveal = useRevealValues(cluster, release.namespace, release.name);
  const preview = usePreview(cluster);
  const job = useHelmJob(cluster);
  const [chart, setChart] = useState<ChartInput>({ source: '', chart: release.chart, version: '', oci: '' });
  const [original, setOriginal] = useState('');
  const [text, setText] = useState('');
  const [previewed, setPreviewed] = useState<string>();
  const { mutate: readValues } = reveal;
  useEffect(() => {
    readValues(release.revision, {
      onSuccess: (v) => {
        setOriginal(v.userValues);
        setText((current) => (current === '' ? v.userValues : current));
      },
    });
  }, [readValues, release.revision]);

  const values = parseValues(text);
  const reference = chartRef(chart);
  const key = JSON.stringify([chart, text]);
  const action = () =>
    reference && values.ok
      ? ({
          action: 'upgrade',
          namespace: release.namespace,
          name: release.name,
          chart: reference,
          values: values.value,
        } as const)
      : undefined;
  const body = action();
  const normalized = (t: string) => {
    const v = parseValues(t);
    return v.ok && Object.keys(v.value).length > 0 ? stringify(v.value, { lineWidth: 0 }) : '';
  };
  return (
    <Dialog title={`Upgrade ${release.name}`} size={860} onClose={() => onClose()}>
      <DialogBody>
        <ChartFields value={chart} onChange={setChart} repositories={repos.data ?? []} />
        <h3 className="kl-label">Values (YAML)</h3>
        <YamlEditor label="Values (YAML)" value={text} onChange={setText} />
        <ErrorText
          message={values.ok ? (preview.error?.message ?? job.error ?? reveal.error?.message) : values.error}
        />
        <Button
          disabled={!body || preview.isPending}
          onClick={() => {
            if (body) preview.mutate(body, { onSuccess: () => setPreviewed(key) });
          }}
        >
          Preview
        </Button>
        {previewed === key && preview.data && values.ok && (
          <>
            <Section title="Values" label="Values diff" level={3}>
              <SavePreview diff={diffLines(normalized(original), normalized(text))} />
            </Section>
            <Section title="Manifest" label="Manifest diff" level={3}>
              <SavePreview diff={diffLines(preview.data.currentManifest, preview.data.newManifest)} />
            </Section>
          </>
        )}
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            kind="primary"
            disabled={previewed !== key || !body || job.busy}
            onClick={() => {
              if (body) void job.start(body, release.revision).then((ok) => ok && onClose());
            }}
          >
            Confirm upgrade
          </Button>
        </DialogActions>
      </DialogBody>
    </Dialog>
  );
}
