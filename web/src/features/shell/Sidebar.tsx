import { Loading } from '../../components/Loading';
import { VisuallyHidden } from '@mantine/core';
import { IconChevronDown, IconPuzzle } from '@tabler/icons-react';
import { useId, type ReactNode } from 'react';
import { findResource, useDiscovery, type Discovery } from '../../api/discovery';
import { useAccess, type AccessCheck } from '../../api/access';
import { knownKinds } from '../../kinds/registry';
import { clusterPath } from '../../lib/paths';
import { CrdSidebarSection } from '../crds/CrdSidebarSection';
import { customKinds } from '../crds/customKinds';
import { claimedBy, MODULE_ENTRIES, visibleEntries, type ModuleStatus } from '../modules/registry';
import { useModules } from '../modules/useModules';
import { useLayout } from '../../state/layout';
import { navIcon } from './icons';
import { NavItem } from './NavItem';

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
    <NavItem key={e.name} to={`${clusterPath(cluster)}/modules/${e.name}`} icon={IconPuzzle}>
      {e.title}
    </NavItem>
  );
  const security = entries.filter((e) => e.group === 'Security');
  return (
    <>
      <ul className="nav-list">{entries.filter((e) => e.group === undefined).map(link)}</ul>
      {security.length > 0 && (
        <div role="group" aria-label="Security">
          <h3>Security</h3>
          <ul className="nav-list">{security.map(link)}</ul>
        </div>
      )}
    </>
  );
}

/** A section with a heading that opens and closes it. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const { closedSections, toggleSection } = useLayout();
  const id = useId();
  const open = !closedSections.includes(title);
  return (
    <section aria-label={title} className="nav-section">
      <h2>
        <button
          type="button"
          className="nav-section-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => toggleSection(title)}
        >
          {title}
          <IconChevronDown size={14} aria-hidden />
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}

function Items({ section, items }: { section: string; items: Item[] }) {
  const list = (
    <ul className="nav-list">
      {items.map((item) => (
        <NavItem key={item.key} to={item.to} icon={navIcon(section, item.key)}>
          {item.title}
        </NavItem>
      ))}
    </ul>
  );
  // A section that is one page of the same name is just the link; its heading stays for screen readers.
  if (items.length === 1 && items[0]?.title === section)
    return (
      <section aria-label={section} className="nav-section" data-page>
        <VisuallyHidden component="h2">{section}</VisuallyHidden>
        {list}
      </section>
    );
  return <Section title={section}>{list}</Section>;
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
          <Section key={section} title={section}>
            <CrdSidebarSection cluster={cluster} kinds={custom} />
          </Section>
        ) : section === 'Modules' ? (
          <Section key={section} title={section}>
            <ModuleLinks cluster={cluster} entries={entries} />
          </Section>
        ) : (
          <Items key={section} section={section} items={bySection.get(section) ?? []} />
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
