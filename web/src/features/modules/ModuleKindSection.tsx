import { Link } from 'react-router';
import { Loading } from '../../components/Loading';
import { DataTable, Section } from '../../components/Page';
import { StatusBadge } from '../../components/StatusBadge';
import { CONDITIONS, listFields, conditionStatus } from '../../kinds/columns';
import { mergeFields } from '../../lib/fields';
import { getKind } from '../../kinds/registry';
import type { Severity, Status } from '../../kinds/types';
import { useNow } from '../../lib/clock';
import { getArray, getString } from '../../lib/path';
import { clusterPath, resourcePath } from '../../lib/paths';
import type { K8sObject } from '../../state/live';
import { useLive } from '../../state/useLive';
import type { ModuleKind } from './registry';

/** The rows shown on the module's page; the list has them all. */
const SHOWN = 10;
/** The columns after the name and the status that fit beside them. */
const COLUMNS = 6;
/** What the badge says already. */
const SAID = ['name', 'ready', 'status', 'condition', 'reason', 'accepted', 'programmed'];
const MINUTE = 60_000;
const ORDER: Severity[] = ['error', 'warning', 'pending', 'unknown', 'ok'];

/** What `statusOf` reads when the kind has no status of its own. */
const HEALTH = [...CONDITIONS, 'status.conditions.reason'];

/** The health of an object: what its kind says, else its Ready condition. */
function statusOf(own: ((o: K8sObject) => Status) | undefined, o: K8sObject): Status {
  if (own) return own(o);
  const condition = getArray(o, 'status.conditions').find((c) => getString(c, 'type') === 'Ready');
  switch (conditionStatus('Ready')(o)) {
    case 'True':
      return { text: 'Ready', severity: 'ok' };
    case 'False':
      return { text: getString(condition, 'reason') || 'Not ready', severity: 'error' };
    default:
      return { text: 'Unknown', severity: 'unknown' };
  }
}

/** The objects of one kind of a module, those that need attention first, and the way to the whole list. */
export function ModuleKindSection({ cluster, kind }: { cluster: string; kind: ModuleKind }) {
  const { group, version, resource } = kind;
  const descriptor = getKind(group, kind.kind);
  const live = useLive({
    cluster,
    group,
    version,
    resource,
    namespace: '',
    fields: mergeFields(listFields(descriptor), HEALTH),
  });
  const now = useNow(MINUTE);
  const list = `${clusterPath(cluster)}/${group || 'core'}/${kind.kind}`;
  const rows = live.items
    .map((o) => ({ o, status: statusOf(descriptor.status, o) }))
    .sort((a, b) => ORDER.indexOf(a.status.severity) - ORDER.indexOf(b.status.severity));
  // The badge says what the columns of the conditions say, and a column nobody fills is left out.
  const columns = descriptor.columns
    .filter((c) => !SAID.includes(c.id) && rows.some(({ o }) => String(c.value(o, now)) !== ''))
    .slice(0, COLUMNS);
  return (
    <Section
      title={descriptor.title}
      label={kind.kind}
      actions={
        <Link to={list} aria-label={`All ${descriptor.title}`}>
          {live.status === 'loading' ? 'Open the list' : `All ${live.items.length}`}
        </Link>
      }
    >
      {live.status === 'loading' && <Loading lines={3} />}
      {live.status === 'error' && <p className="kl-dim">{live.error?.message}</p>}
      {(live.status === 'live' || live.status === 'paused') && rows.length === 0 && (
        <p className="kl-dim">There are none in this cluster.</p>
      )}
      {rows.length > 0 && (
        <DataTable label={descriptor.title}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              {columns.map((c) => (
                <th key={c.id}>{c.title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, SHOWN).map(({ o, status }) => {
              const [name, namespace] = [getString(o, 'metadata.name'), getString(o, 'metadata.namespace')];
              return (
                <tr key={`${namespace}/${name}`}>
                  <td>
                    <Link to={resourcePath({ cluster, namespace, group, kind: kind.kind, name })}>
                      {name}
                    </Link>
                  </td>
                  <td>
                    <StatusBadge status={status} />
                  </td>
                  {columns.map((c) => (
                    <td key={c.id}>{c.text?.(o, now) ?? c.value(o, now)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </Section>
  );
}
