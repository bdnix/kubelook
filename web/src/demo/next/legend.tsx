import { Badge, toneColour } from './parts';
import { kindLook } from './icons';

export * from '../../features/resourcemap/legend';

const KINDS = [
  'Ingress',
  'Service',
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'Pod',
  'ConfigMap',
  'Secret',
  'PersistentVolumeClaim',
  'HelmRelease',
];

/** What the icons and dots of the map mean. */
export function Legend() {
  return (
    <section aria-label="Legend" className="nx-legend">
      {KINDS.map((k) => (
        <span key={k}>
          <Badge icon={kindLook(k).Icon} colour={kindLook(k).colour} size={22} />
          {k}
        </span>
      ))}
      {(['ok', 'warning', 'error'] as const).map((s) => (
        <span key={s}>
          <i style={{ background: toneColour(s) }} />
          {{ ok: 'Running', warning: 'Pending', error: 'Failed' }[s]}
        </span>
      ))}
    </section>
  );
}
