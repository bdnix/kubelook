import type { Icon } from '@tabler/icons-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Meter, Panel, Pill, toneColour, type Part } from '../../components/Dashboard';
import { podSeverity, podStatus } from '../../kinds/core/pods';
import { kindLook } from '../../kinds/icons';
import type { Status } from '../../kinds/types';
import { formatAge } from '../../lib/age';
import type { Field } from '../../lib/fields';
import { getString } from '../../lib/path';
import { resourcePath } from '../../lib/paths';
import { limitOf } from '../../lib/podResources';
import type { K8sObject, LiveStatus } from '../../state/live';
import { cpuText, memoryText } from '../metrics/columns';
import { usePodMetrics } from '../metrics/useMetrics';

export function podStatusOf(pod: K8sObject): Status {
  const text = podStatus(pod);
  return { text, severity: podSeverity(text) };
}

const isDone = (s: Status) => s.text === 'Succeeded' || s.text === 'Completed';

/** Pods by state, in the order they are stacked. */
export function podParts(pods: K8sObject[]): Part[] {
  const states = pods.map(podStatusOf);
  const count = (f: (s: Status) => boolean) => states.filter(f).length;
  const running = count((s) => s.severity === 'ok' && !isDone(s));
  const done = count(isDone);
  const failing = count((s) => s.severity === 'error');
  const unknown = count((s) => s.severity === 'unknown');
  return [
    { label: 'Running', value: running, colour: toneColour('ok') },
    {
      label: 'Pending',
      value: pods.length - running - done - failing - unknown,
      colour: toneColour('warning'),
    },
    { label: 'Failing', value: failing, colour: toneColour('error') },
    ...(done > 0 ? [{ label: 'Completed', value: done, colour: 'var(--series-other)' }] : []),
    ...(unknown > 0 ? [{ label: 'Unknown', value: unknown, colour: toneColour('unknown') }] : []),
  ];
}

/** What a view needs of the pods it chooses by their labels and shows in `PodRows`. */
export const POD_ROWS: readonly Field[] = ['metadata.labels', 'spec.containers.resources.limits.memory'];

const FIRST = 20;

/** Pods, one per row: status, usage and age, each a link. A long list starts with its first twenty. */
export function PodRows({
  cluster,
  pods,
  now,
  title = 'Pods',
  icon = kindLook('Pod').Icon,
  status = 'live',
}: {
  cluster: string;
  pods: K8sObject[];
  now: number;
  title?: string;
  icon?: Icon;
  /** Of the list the pods come from: one that failed is not an empty one. */
  status?: LiveStatus;
}) {
  const [all, setAll] = useState(false);
  const spaces = new Set(pods.map((p) => getString(p, 'metadata.namespace')));
  const metrics = usePodMetrics(cluster, spaces.size === 1 ? ([...spaces][0] ?? '') : '', pods.length > 0);
  const used = (p: K8sObject) =>
    metrics.byKey.get(`${getString(p, 'metadata.namespace')}/${getString(p, 'metadata.name')}`);
  const shown = all ? pods : pods.slice(0, FIRST);
  const most = Math.max(1, ...shown.map((p) => used(p)?.memoryBytes ?? 0));
  const busiest = Math.max(1, ...shown.map((p) => used(p)?.cpuMillicores ?? 0));
  return (
    <Panel title={title} icon={icon} note={pods.length || undefined} flush>
      {pods.length === 0 ? (
        <p className="dash-empty">
          {status === 'error'
            ? 'You may not list pods here.'
            : status === 'loading'
              ? 'Loading…'
              : 'None right now.'}
        </p>
      ) : (
        <table className="dash-table" aria-label={title}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th>CPU</th>
              <th>Memory</th>
              <th>Age</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const u = used(p);
              const name = getString(p, 'metadata.name');
              const namespace = getString(p, 'metadata.namespace');
              const limit = limitOf(p, 'memory');
              return (
                <tr key={getString(p, 'metadata.uid') || `${namespace}/${name}`}>
                  <td>
                    <Link to={resourcePath({ cluster, namespace, group: '', kind: 'Pod', name })}>
                      {name}
                    </Link>
                  </td>
                  <td>
                    <Pill status={podStatusOf(p)} />
                  </td>
                  <td>
                    {u ? (
                      <Meter
                        label={`CPU of ${name}`}
                        used={u.cpuMillicores}
                        total={busiest}
                        relative
                        text={cpuText(u.cpuMillicores)}
                      />
                    ) : (
                      '–'
                    )}
                  </td>
                  <td>
                    {u ? (
                      <Meter
                        label={`Memory of ${name}`}
                        used={u.memoryBytes}
                        total={limit ?? most}
                        relative={limit === undefined}
                        text={memoryText(u.memoryBytes)}
                        colour="var(--series-3)"
                      />
                    ) : (
                      '–'
                    )}
                  </td>
                  <td>{formatAge(getString(p, 'metadata.creationTimestamp'), now)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {shown.length < pods.length && (
        <button type="button" className="dash-more" onClick={() => setAll(true)}>
          {`Show all ${pods.length}`}
        </button>
      )}
    </Panel>
  );
}
