import { IconBox, IconKey, IconShieldLock, IconUsers, IconWorld } from '@tabler/icons-react';
import { Link } from 'react-router';
import { KindBadge, Panel, Tile, Tiles, toneColour } from '../../../components/Dashboard';
import { getArray, getString } from '../../../lib/path';
import { resourcePath } from '../../../lib/paths';
import { type Rule, reachOf } from '../../../lib/rbac';
import type { K8sObject } from '../../../state/live';
import { POD_ROWS, PodRows } from '../PodRows';
import { useKindItems, useKindList } from '../useDetails';
import { Chip, type Part, RBAC, Text, nameOf, spaceOf } from './shared';

const VERBS: Record<string, string> = {
  '*': toneColour('error'),
  delete: toneColour('error'),
  deletecollection: toneColour('error'),
  create: 'var(--series-2)',
  update: 'var(--series-2)',
  patch: 'var(--series-2)',
};

const byKind = (kind: string, name: string, namespace: string) => (b: K8sObject) =>
  getString(b, 'roleRef.kind') === kind &&
  getString(b, 'roleRef.name') === name &&
  (kind === 'ClusterRole' || spaceOf(b) === namespace);

/** The RoleBindings and ClusterRoleBindings of the cluster, and whether some of them may not be listed. */
function useBindings(cluster: string) {
  const bound = useKindList(cluster, RBAC, 'RoleBinding', '');
  const wide = useKindList(cluster, RBAC, 'ClusterRoleBinding', '');
  return {
    items: [...bound.items, ...wide.items],
    partial: bound.status === 'error' || wide.status === 'error',
  };
}
const PARTIAL = 'You may not list every binding of the cluster, so some may be missing.';

const POWER = {
  everything: { text: 'Everything', tone: 'error' },
  change: { text: 'Can change things', tone: undefined },
  read: { text: 'Read only', tone: undefined },
  nothing: { text: 'Nothing', tone: undefined },
} as const;

function RuleTable({ rules }: { rules: Rule[] }) {
  return (
    <table className="dash-table" aria-label="Rules">
      <thead>
        <tr>
          <th>Resources</th>
          <th>Verbs</th>
        </tr>
      </thead>
      <tbody>
        {rules.map((r, i) => (
          <tr key={i}>
            <td>
              {[...(r.resources ?? []), ...(r.nonResourceURLs ?? [])].map((x) => (
                <Chip key={x}>{x === '*' ? 'everything' : x}</Chip>
              ))}
              <span className="kl-sub">
                {[
                  (r.apiGroups ?? [])
                    .map((g) => (g === '' ? 'core' : g === '*' ? 'every API group' : g))
                    .join(', '),
                  r.resourceNames?.length ? `only ${r.resourceNames.join(', ')}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </td>
            <td>
              {(r.verbs ?? []).map((v) => (
                <Chip key={v} hue={VERBS[v] ?? 'var(--series-1)'}>
                  {v === '*' ? 'every verb' : v}
                </Chip>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const rulesOf = (role: K8sObject | undefined) => getArray(role, 'rules') as Rule[];

export function RoleView({ cluster, object, kind }: Part & { kind: string }) {
  const rules = rulesOf(object);
  const { power, secrets } = reachOf(rules);
  const all = useBindings(cluster);
  const bindings = all.items.filter(byKind(kind, nameOf(object), spaceOf(object)));
  const subjects = bindings.reduce((s, b) => s + getArray(b, 'subjects').length, 0);
  return (
    <>
      <Tiles>
        <Tile
          icon={IconShieldLock}
          label="Power"
          value={<Text>{POWER[power].text}</Text>}
          tone={POWER[power].tone}
          colour="var(--series-5)"
        />
        <Tile
          icon={IconKey}
          label="Reads Secrets"
          value={<Text>{secrets ? 'Yes' : 'No'}</Text>}
          tone={secrets ? 'warning' : 'ok'}
        />
        <Tile
          icon={IconUsers}
          colour="var(--series-5)"
          label="Given to"
          value={subjects}
          of={subjects === 1 ? 'subject' : 'subjects'}
          sub={`by ${bindings.length} ${bindings.length === 1 ? 'binding' : 'bindings'}`}
        />
      </Tiles>
      <Panel title="What it allows" icon={IconShieldLock} flush>
        <RuleTable rules={rules} />
      </Panel>
      <Panel title="Given by" icon={IconUsers} flush>
        {bindings.length === 0 && !all.partial && <p className="dash-empty">No binding uses this role.</p>}
        {all.partial && <p className="dash-empty">{PARTIAL}</p>}
        <ul className="dash-rows">
          {bindings.map((b) => (
            <li key={getString(b, 'metadata.uid') || `${spaceOf(b)}/${nameOf(b)}`}>
              <KindBadge kind="RoleBinding" size={28} />
              <span className="dash-grow">
                <Link
                  to={resourcePath({
                    cluster,
                    namespace: spaceOf(b),
                    group: RBAC,
                    kind: spaceOf(b) ? 'RoleBinding' : 'ClusterRoleBinding',
                    name: nameOf(b),
                  })}
                >
                  {nameOf(b)}
                </Link>
                <span className="kl-sub">
                  {getArray(b, 'subjects')
                    .map((x) => `${getString(x, 'kind')} ${getString(x, 'name')}`)
                    .join(', ')}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

export function BindingView({ cluster, object, kind }: Part & { kind: string }) {
  const role = { kind: getString(object, 'roleRef.kind'), name: getString(object, 'roleRef.name') };
  const subjects = getArray(object, 'subjects');
  const found = useKindItems(cluster, RBAC, role.kind, role.kind === 'Role' ? spaceOf(object) : '', true, {
    fields: ['rules'],
  }).find((r) => nameOf(r) === role.name);
  return (
    <>
      <Tiles>
        <Tile
          icon={IconShieldLock}
          colour="var(--series-5)"
          label={role.kind}
          value={
            <Text>
              <Link
                to={resourcePath({
                  cluster,
                  namespace: role.kind === 'Role' ? spaceOf(object) : undefined,
                  group: RBAC,
                  kind: role.kind,
                  name: role.name,
                })}
              >
                {role.name}
              </Link>
            </Text>
          }
        />
        <Tile
          icon={IconUsers}
          colour="var(--series-5)"
          label="Given to"
          value={subjects.length}
          of={subjects.length === 1 ? 'subject' : 'subjects'}
        />
        <Tile
          icon={IconWorld}
          colour="var(--series-5)"
          label="Where"
          value={<Text>{kind === 'ClusterRoleBinding' ? 'Whole cluster' : spaceOf(object)}</Text>}
          tone={kind === 'ClusterRoleBinding' ? 'warning' : undefined}
        />
      </Tiles>
      <Panel title="Who gets it" icon={IconUsers} flush>
        <ul className="dash-rows">
          {subjects.map((s) => {
            const k = getString(s, 'kind');
            const n = getString(s, 'name');
            return (
              <li key={`${k}${n}`}>
                <KindBadge kind="ServiceAccount" size={28} />
                <span className="dash-grow">
                  {k === 'ServiceAccount' ? (
                    <Link
                      to={resourcePath({
                        cluster,
                        namespace: getString(s, 'namespace'),
                        group: '',
                        kind: k,
                        name: n,
                      })}
                    >
                      {n}
                    </Link>
                  ) : (
                    n
                  )}
                  <span className="kl-sub">{[k, getString(s, 'namespace')].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>
      {found && (
        <Panel title="What they may do" icon={IconShieldLock} flush>
          <RuleTable rules={rulesOf(found)} />
        </Panel>
      )}
    </>
  );
}

export function AccountView({ cluster, object, now }: Part) {
  const list = useKindList(cluster, '', 'Pod', spaceOf(object), true, {
    fields: [...POD_ROWS, 'spec.serviceAccountName'],
  });
  const pods = list.items.filter(
    (p) => (getString(p, 'spec.serviceAccountName') || 'default') === nameOf(object),
  );
  const mine = (b: K8sObject) =>
    getArray(b, 'subjects').some(
      (s) =>
        getString(s, 'kind') === 'ServiceAccount' &&
        getString(s, 'name') === nameOf(object) &&
        getString(s, 'namespace') === spaceOf(object),
    );
  const all = useBindings(cluster);
  const bindings = all.items.filter(mine);
  return (
    <>
      <Tiles>
        <Tile
          icon={IconBox}
          label="Used by"
          value={list.status === 'error' ? '–' : pods.length}
          of={pods.length === 1 ? 'pod' : 'pods'}
        />
        <Tile
          icon={IconShieldLock}
          colour="var(--series-5)"
          label="Roles"
          value={bindings.length}
          sub={
            bindings.length === 0
              ? all.partial
                ? 'none that you may see'
                : 'no rights of its own'
              : bindings.map((b) => getString(b, 'roleRef.name')).join(', ')
          }
        />
      </Tiles>
      {all.partial && <p className="kl-dim">{PARTIAL}</p>}
      {bindings.length > 0 && (
        <Panel title="Roles it has" icon={IconShieldLock} flush>
          <ul className="dash-rows">
            {bindings.map((b) => (
              <li key={getString(b, 'metadata.uid')}>
                <KindBadge kind="Role" size={28} />
                <span className="dash-grow">
                  <Link
                    to={resourcePath({
                      cluster,
                      namespace: getString(b, 'roleRef.kind') === 'Role' ? spaceOf(b) : undefined,
                      group: RBAC,
                      kind: getString(b, 'roleRef.kind'),
                      name: getString(b, 'roleRef.name'),
                    })}
                  >
                    {getString(b, 'roleRef.name')}
                  </Link>
                  <span className="kl-sub">{`by ${nameOf(b)}`}</span>
                </span>
                <Chip>{spaceOf(b) || 'whole cluster'}</Chip>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <PodRows cluster={cluster} pods={pods} now={now} title="Used by" status={list.status} />
    </>
  );
}
