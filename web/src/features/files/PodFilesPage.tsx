import { IconFolder } from '@tabler/icons-react';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/Page';
import { Select } from '../../components/Select';
import { useState } from 'react';
import { getString } from '../../lib/path';
import { useKindItems } from '../details/useDetails';
import { ContainerPicker, runningContainers } from '../shell/ContainerPicker';
import { FilesPanel } from './FilesPanel';
import type { StartDownload } from '../../lib/saveFile';

/** The Pod Files page: pick a namespace, a pod and a container, then browse its files. */
export function PodFilesPage({ cluster, startDownload }: { cluster: string; startDownload?: StartDownload }) {
  const namespaces = useKindItems(cluster, '', 'Namespace', '', true);
  const [namespace, setNamespace] = useState('');
  const [podName, setPodName] = useState('');
  const [containerName, setContainerName] = useState('');
  const pods = useKindItems(cluster, '', 'Pod', namespace, namespace !== '', {
    fields: ['status.ephemeralContainerStatuses.name', 'status.ephemeralContainerStatuses.state'],
  });
  const pod = pods.find((p) => getString(p, 'metadata.name') === podName);
  const containers = pod ? runningContainers(pod) : [];
  const container = containers.some((c) => c.name === containerName)
    ? containerName
    : (containers[0]?.name ?? '');
  const names = (items: Record<string, unknown>[]) => items.map((i) => getString(i, 'metadata.name')).sort();

  return (
    <div className="kl-stack">
      <PageHeader title="Pod Files">
        <Select
          label="Namespace"
          value={namespace}
          onChange={(v) => {
            setNamespace(v);
            setPodName('');
          }}
          options={[{ value: '', label: 'Choose a namespace' }, ...names(namespaces)]}
        />
        <Select
          label="Pod"
          value={podName}
          onChange={setPodName}
          disabled={namespace === ''}
          options={[{ value: '', label: 'Choose a pod' }, ...names(pods)]}
        />
        {containers.length > 0 && (
          <ContainerPicker containers={containers} value={container} onChange={setContainerName} />
        )}
      </PageHeader>
      {!pod && (
        <EmptyState title="Choose a pod" icon={<IconFolder size={24} stroke={1.5} />}>
          Pick a namespace and a running pod to browse the files of its containers.
        </EmptyState>
      )}
      {pod && container !== '' && (
        <FilesPanel target={{ cluster, namespace, pod: podName, container }} startDownload={startDownload} />
      )}
    </div>
  );
}
