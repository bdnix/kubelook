import { IconBox } from '@tabler/icons-react';
import { Select } from '../../components/Select';
import { getArray, getString } from '../../lib/path';
import type { K8sObject } from '../../state/live';

export interface ShellContainer {
  name: string;
  kind: 'container' | 'init' | 'ephemeral';
}

const running = (status: unknown) =>
  (status as { state?: { running?: unknown } } | null)?.state?.running !== undefined;

/** The containers of a pod a shell can start in: running ones, init containers and ephemeral containers included. */
export function runningContainers(pod: K8sObject): ShellContainer[] {
  const pick = (path: string, kind: ShellContainer['kind']) =>
    getArray(pod, path)
      .filter(running)
      .map((s) => ({ name: getString(s, 'name'), kind }));
  return [
    ...pick('status.containerStatuses', 'container'),
    ...pick('status.initContainerStatuses', 'init'),
    ...pick('status.ephemeralContainerStatuses', 'ephemeral'),
  ];
}

const SUFFIX: Record<ShellContainer['kind'], string> = {
  container: '',
  init: ' (init)',
  ephemeral: ' (debug)',
};

export function ContainerPicker({
  containers,
  value,
  onChange,
}: {
  containers: ShellContainer[];
  value: string;
  onChange: (name: string) => void;
}) {
  return (
    <Select
      label="Container"
      hideLabel
      value={value}
      onChange={onChange}
      icon={<IconBox size={14} />}
      options={containers.map((c) => ({ value: c.name, label: `${c.name}${SUFFIX[c.kind]}` }))}
    />
  );
}
