import { IconPhoto } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { KindBadge, Panel } from '../../../components/Dashboard';
import { kindLook } from '../../../kinds/icons';
import { get, getArray, getNumber, getString } from '../../../lib/path';
import { resourcePath } from '../../../lib/paths';
import type { K8sObject } from '../../../state/live';

/** What every overview is given. */
export interface Part {
  cluster: string;
  object: K8sObject;
  now: number;
}

export const nameOf = (o: unknown) => getString(o, 'metadata.name');

export const spaceOf = (o: unknown) => getString(o, 'metadata.namespace');

export const RBAC = 'rbac.authorization.k8s.io';

/** Another object, with the icon of its kind. */
export function Ref({
  cluster,
  group = '',
  kind,
  name,
  namespace,
}: {
  cluster: string;
  group?: string;
  kind: string;
  name: string;
  namespace?: string;
}) {
  const { Icon: I, colour } = kindLook(kind);
  return (
    <span className="dash-ref">
      <I size={15} stroke={1.75} color={colour} aria-hidden />
      <Link to={resourcePath({ cluster, namespace, group, kind, name })}>{name}</Link>
    </span>
  );
}

export const Chip = ({ children, hue }: { children: ReactNode; hue?: string }) => (
  <span
    className="dash-chip"
    data-hue={hue ? true : undefined}
    style={hue ? ({ '--hue': hue } as object) : undefined}
  >
    {children}
  </span>
);

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="dash-facts">
      {items
        .filter(([, v]) => v !== '' && v !== undefined && v !== null && v !== false)
        .map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}=`}>{v}</dd>])}
    </dl>
  );
}

export const Text = ({ children }: { children: ReactNode }) => <span className="dash-word">{children}</span>;

/** What runs in a pod template: images, requests and what it reads. */
export function Template({
  cluster,
  object,
  at = 'spec.template.spec',
}: {
  cluster: string;
  object: K8sObject;
  at?: string;
}) {
  const spec = get(object, at);
  return (
    <Panel title="Containers" icon={IconPhoto} flush>
      <ul className="dash-rows">
        {getArray(spec, 'containers').map((c) => {
          const image = getString(c, 'image');
          const [, path = image, tag = ''] = /^(.*?)(?::([^:/]+))?$/.exec(image) ?? [];
          return (
            <li key={nameOf(c) || getString(c, 'name')}>
              <KindBadge kind="Pod" size={28} />
              <span className="dash-grow">
                <strong>{getString(c, 'name')}</strong>
                <span className="kl-sub">{path}</span>
              </span>
              {getArray(c, 'ports').map((p) => (
                <Chip key={getNumber(p, 'containerPort')}>{`:${getNumber(p, 'containerPort')}`}</Chip>
              ))}
              {tag && <Chip hue="var(--series-1)">{tag}</Chip>}
            </li>
          );
        })}
        {getArray(spec, 'volumes').map((v) => {
          const map = getString(v, 'configMap.name');
          return map ? (
            <li key={getString(v, 'name')}>
              <KindBadge kind="ConfigMap" size={28} />
              <Ref cluster={cluster} kind="ConfigMap" name={map} namespace={spaceOf(object)} />
            </li>
          ) : null;
        })}
      </ul>
    </Panel>
  );
}
