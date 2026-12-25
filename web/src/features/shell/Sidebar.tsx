import { Loading } from '../../components/Loading';
import { NavLink } from 'react-router';
import { findResource, useDiscovery, type Discovery } from '../../api/discovery';
import { useAccess, type AccessCheck } from '../../api/access';
import { knownKinds } from '../../kinds/registry';
import { clusterPath } from '../../lib/paths';
import { CrdSidebarSection } from '../crds/CrdSidebarSection';
import { customKinds } from '../crds/customKinds';
import { claimedBy, MODULE_ENTRIES, visibleEntries, type ModuleStatus } from '../modules/registry';
import { useModules } from '../modules/useModules';

/** The sections of the resource sidebar, in the order of the spec. */
export const SECTIONS = [
  'Overview',
  'Workloads',
  'Config',
  'Network',
  'Storage',
  'Cluster',
  'Access Control',
  'Helm',
  'FluxCD',
  'Resource Map',
  'Pod Files',
  'Modules',
  'Custom Resources',
  'Events',
] as const;

interface Item {
  key: string;
  title: string;
  to: string;
}

/** Pages that are not Kubernetes kinds. Later pull requests add Overview, Helm, FluxCD and the others here. */
const PAGES: { section: string; title: string; path: string; module?: string }[] = [
  { section: 'Overview', title: 'Overview', path: '' },
  { section: 'FluxCD', title: 'Dashboard', path: 'flux', module: 'flux' },
  { section: 'Access Control', title: 'Who can…', path: 'who-can' },
  { section: 'Helm', title: 'Releases', path: 'helm' },
  { section: 'Resource Map', title: 'Resource Map', path: 'resource-map' },
  { section: 'Pod Files', title: 'Pod Files', path: 'pod-files' },
];

export interface SidebarProps {
  cluster: string;
  /** Undefined while discovery loads. */
  discovery: Discovery | undefined;
  /** The modules of the cluster; undefined while they load (custom kinds wait for them). */
  modules?: ModuleStatus[] | undefined;
  /** Whether the user may list the resource; undefined while the answer is not known (the item is shown). */
  canList: (group: string, resource: string) => boolean | undefined;
}

function kindItems(cluster: string, discovery: Discovery, canList: SidebarProps['canList']) {
  const bySection = new Map<string, Item[]>();
  for (const k of knownKinds()) {
    const served = findResource(discovery, k.group, k.kind);
    if (!served || canList(served.group, served.resource) === false) continue;
    const items = bySection.get(k.section) ?? [];
    items.push({
      key: `${k.group}/${k.kind}`,
      title: k.title,
      to: `${clusterPath(cluster)}/${k.group || 'core'}/${k.kind}`,
    });
    bySection.set(k.section, items);
  }
  return bySection;
}

function ModuleLinks({ cluster, entries }: { cluster: string; entries: typeof MODULE_ENTRIES }) {
  const link = (e: (typeof MODULE_ENTRIES)[number]) => (
    <li key={e.name}>
      <NavLink to={`${clusterPath(cluster)}/modules/${e.name}`} end>
        {e.title}
      </NavLink>
    </li>
  );
  const security = entries.filter((e) => e.group === 'Security');
  return (
    <>
      <ul>{entries.filter((e) => e.group === undefined).map(link)}</ul>
      {security.length > 0 && (
        <div role="group" aria-label="Security">
          <h3>Security</h3>
          <ul>{security.map(link)}</ul>
        </div>
      )}
    </>
  );
}

/** The resource sidebar: sections and kinds the cluster serves and the user may list. */
export function Sidebar({ cluster, discovery, modules, canList }: SidebarProps) {
  if (!discovery) return <Loading />;
  const bySection = kindItems(cluster, discovery, canList);
  const custom = modules
    ? customKinds(discovery, claimedBy(modules)).filter((k) => canList(k.group, k.resource) !== false)
    : [];
  const entries = modules ? visibleEntries(modules, canList) : [];
  for (const p of PAGES) {
    if (p.module && !modules?.some((m) => m.name === p.module && m.active)) continue;
    const items = bySection.get(p.section) ?? [];
    items.push({
      key: p.path || 'overview',
      title: p.title,
      to: p.path ? `${clusterPath(cluster)}/${p.path}` : clusterPath(cluster),
    });
    bySection.set(p.section, items);
  }
  const has = (section: string) =>
    section === 'Custom Resources'
      ? custom.length > 0
      : section === 'Modules'
        ? entries.length > 0
        : (bySection.get(section)?.length ?? 0) > 0;
  return (
    <>
      {SECTIONS.filter(has).map((section) =>
        section === 'Custom Resources' ? (
          <section key={section} aria-label={section} className="sidebar-section">
            <h2>{section}</h2>
            <CrdSidebarSection cluster={cluster} kinds={custom} />
          </section>
        ) : section === 'Modules' ? (
          <section key={section} aria-label={section} className="sidebar-section">
            <h2>{section}</h2>
            <ModuleLinks cluster={cluster} entries={entries} />
          </section>
        ) : (
          <section key={section} aria-label={section} className="sidebar-section">
            <h2>{section}</h2>
            <ul>
              {bySection.get(section)?.map((item) => (
                <li key={item.key}>
                  <NavLink to={item.to} end>
                    {item.title}
                  </NavLink>
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
    </>
  );
}

function listChecks(discovery: Discovery | undefined): AccessCheck[] {
  if (!discovery) return [];
  const served = [
    ...knownKinds().flatMap((k) => findResource(discovery, k.group, k.kind) ?? []),
    ...customKinds(discovery),
  ];
  return served.map((r) => ({ verb: 'list', group: r.group, resource: r.resource }));
}

/** The sidebar of an open cluster, with discovery and the access checks behind it. */
export function ResourceSidebar({ cluster }: { cluster: string }) {
  const discovery = useDiscovery(cluster);
  const checks = listChecks(discovery.data);
  const access = useAccess(cluster, checks);
  const canList = (group: string, resource: string): boolean | undefined => {
    const i = checks.findIndex((c) => c.group === group && c.resource === resource);
    return i < 0 ? undefined : access.data?.[i]?.allowed;
  };
  const modules = useModules(cluster);
  return <Sidebar cluster={cluster} discovery={discovery.data} modules={modules} canList={canList} />;
}
