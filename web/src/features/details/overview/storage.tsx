import { IconCheck, IconDatabase, IconInfoCircle, IconScale, IconUsers } from '@tabler/icons-react';
import { Link } from 'react-router';
import { KindBadge, Panel, Tile, Tiles } from '../../../components/Dashboard';
import { SEVERITY } from '../../../components/StatusBadge';
import type { Severity } from '../../../kinds/types';
import { get, getArray, getString } from '../../../lib/path';
import { resourcePath } from '../../../lib/paths';
import { formatBytes, parseQuantity } from '../../../lib/quantity';
import { podsMountingClaim } from '../../../lib/related';
import type { K8sObject } from '../../../state/live';
import { PodRows } from '../PodRows';
import { useKindItems } from '../useDetails';
import { Chip, Facts, type Part, Ref, Text, nameOf } from './shared';

const MODES: Record<string, string> = {
  ReadWriteOnce: 'Written by one node',
  ReadOnlyMany: 'Read by many nodes',
  ReadWriteMany: 'Written by many nodes',
  ReadWriteOncePod: 'Written by one pod',
};

const size = (q: string) => {
  const b = parseQuantity(q);
  return Number.isFinite(b) ? formatBytes(b) : '–';
};

const phase = (o: K8sObject) => {
  const text = getString(o, 'status.phase');
  return {
    text,
    severity: (text === 'Bound' || text === 'Available'
      ? 'ok'
      : text === 'Pending'
        ? 'pending'
        : 'error') as Severity,
  };
};

export function ClaimView({ cluster, object, now, pods }: Part & { pods: K8sObject[] }) {
  const s = phase(object);
  const volume = getString(object, 'spec.volumeName');
  return (
    <>
      <Tiles>
        <Tile
          icon={IconDatabase}
          colour="var(--series-3)"
          label="Size"
          value={size(
            getString(object, 'status.capacity.storage') ||
              getString(object, 'spec.resources.requests.storage'),
          )}
        />
        <Tile
          icon={SEVERITY[s.severity].Icon}
          label="Status"
          value={<Text>{s.text}</Text>}
          tone={s.severity}
        />
        <Tile
          icon={IconUsers}
          colour="var(--series-3)"
          label="Access"
          value={
            <Text>
              {getArray(object, 'spec.accessModes')
                .map((m) => MODES[String(m)] ?? String(m))
                .join(', ')}
            </Text>
          }
        />
      </Tiles>
      <Panel title="Storage" icon={IconDatabase}>
        <Facts
          items={[
            [
              'Volume',
              volume ? <Ref cluster={cluster} kind="PersistentVolume" name={volume} /> : 'Not bound yet',
            ],
            [
              'Storage class',
              <Ref
                key="c"
                cluster={cluster}
                group="storage.k8s.io"
                kind="StorageClass"
                name={getString(object, 'spec.storageClassName')}
              />,
            ],
          ]}
        />
      </Panel>
      <PodRows cluster={cluster} pods={podsMountingClaim(object, pods)} now={now} title="Mounted by" />
    </>
  );
}

export function VolumeView({ cluster, object }: Part) {
  const s = phase(object);
  const keep = getString(object, 'spec.persistentVolumeReclaimPolicy');
  return (
    <>
      <Tiles>
        <Tile
          icon={IconDatabase}
          colour="var(--series-3)"
          label="Size"
          value={size(getString(object, 'spec.capacity.storage'))}
        />
        <Tile
          icon={SEVERITY[s.severity].Icon}
          label="Status"
          value={<Text>{s.text}</Text>}
          tone={s.severity}
        />
        <Tile
          icon={IconInfoCircle}
          colour="var(--series-3)"
          label="If the claim is deleted"
          value={<Text>{keep === 'Retain' ? 'Data is kept' : 'Data is deleted'}</Text>}
          sub={keep}
        />
      </Tiles>
      <Panel title="Storage" icon={IconDatabase}>
        <Facts
          items={[
            [
              'Claimed by',
              getString(object, 'spec.claimRef.name') ? (
                <Ref
                  cluster={cluster}
                  kind="PersistentVolumeClaim"
                  name={getString(object, 'spec.claimRef.name')}
                  namespace={getString(object, 'spec.claimRef.namespace')}
                />
              ) : (
                'Nobody'
              ),
            ],
            ['Namespace', getString(object, 'spec.claimRef.namespace')],
            [
              'Storage class',
              <Ref
                key="c"
                cluster={cluster}
                group="storage.k8s.io"
                kind="StorageClass"
                name={getString(object, 'spec.storageClassName')}
              />,
            ],
            [
              'Access',
              getArray(object, 'spec.accessModes')
                .map((m) => MODES[String(m)] ?? String(m))
                .join(', '),
            ],
          ]}
        />
      </Panel>
    </>
  );
}

export function StorageClassView({ cluster, object }: Part) {
  const volumes = useKindItems(cluster, '', 'PersistentVolume', '', true).filter(
    (v) => getString(v, 'spec.storageClassName') === nameOf(object),
  );
  const total = volumes.reduce((s, v) => s + (parseQuantity(getString(v, 'spec.capacity.storage')) || 0), 0);
  const isDefault =
    (get(object, 'metadata.annotations') as Record<string, string> | undefined)?.[
      'storageclass.kubernetes.io/is-default-class'
    ] === 'true';
  return (
    <>
      <Tiles>
        <Tile
          icon={IconDatabase}
          colour="var(--series-3)"
          label="Volumes"
          value={volumes.length}
          sub={`${formatBytes(total)} in all`}
        />
        <Tile
          icon={IconCheck}
          label="Default class"
          value={<Text>{isDefault ? 'Yes' : 'No'}</Text>}
          tone={isDefault ? 'ok' : undefined}
        />
        <Tile
          icon={IconScale}
          colour="var(--series-3)"
          label="Volumes can grow"
          value={<Text>{get(object, 'allowVolumeExpansion') === true ? 'Yes' : 'No'}</Text>}
        />
      </Tiles>
      <Panel title="How volumes are made" icon={IconInfoCircle}>
        <Facts
          items={[
            ['Provisioner', <code key="p">{getString(object, 'provisioner')}</code>],
            [
              'Created',
              getString(object, 'volumeBindingMode') === 'WaitForFirstConsumer'
                ? 'When the first pod needs it'
                : 'At once',
            ],
            [
              'If the claim is deleted',
              getString(object, 'reclaimPolicy') === 'Delete'
                ? 'The volume is deleted'
                : 'The volume is kept',
            ],
            [
              'Parameters',
              Object.entries((get(object, 'parameters') as Record<string, string> | undefined) ?? {}).map(
                ([k, v]) => <Chip key={k}>{`${k}: ${v}`}</Chip>,
              ),
            ],
          ]}
        />
      </Panel>
      <Panel title="Volumes" icon={IconDatabase} flush>
        <ul className="dash-rows">
          {volumes.map((v) => (
            <li key={nameOf(v)}>
              <KindBadge kind="PersistentVolume" size={28} />
              <span className="dash-grow">
                <Link to={resourcePath({ cluster, group: '', kind: 'PersistentVolume', name: nameOf(v) })}>
                  {nameOf(v)}
                </Link>
                <span className="kl-sub">{`${getString(v, 'spec.claimRef.namespace')}/${getString(v, 'spec.claimRef.name')}`}</span>
              </span>
              <Chip>{size(getString(v, 'spec.capacity.storage'))}</Chip>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
