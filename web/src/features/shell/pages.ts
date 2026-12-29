import { useAccess, type AccessCheck } from '../../api/access';
import { findResource, type Discovery } from '../../api/discovery';
import { knownKinds } from '../../kinds/registry';
import { customKinds } from '../crds/customKinds';
import type { ModuleStatus } from '../modules/registry';

interface Page {
  section: string;
  /** Its name in the sidebar, under the heading of the section. */
  title: string;
  /** Its name in the palette, where no heading says what it belongs to; the title when absent. */
  fullTitle?: string;
  path: string;
  /** The module the cluster needs for it. */
  module?: string;
}

/** Pages of a cluster that are not Kubernetes kinds. */
const PAGES: Page[] = [
  { section: 'Overview', title: 'Overview', path: '' },
  { section: 'FluxCD', title: 'Dashboard', fullTitle: 'Flux dashboard', path: 'flux', module: 'flux' },
  { section: 'Access Control', title: 'Who can…', path: 'who-can' },
  { section: 'Helm', title: 'Releases', fullTitle: 'Helm releases', path: 'helm' },
  { section: 'Resource Map', title: 'Resource Map', path: 'resource-map' },
  { section: 'Pod Files', title: 'Pod Files', path: 'pod-files' },
];

/** The pages the cluster has: those of a module only while it is active. */
export function pagesOf(modules: ModuleStatus[] | undefined): Page[] {
  return PAGES.filter((p) => !p.module || modules?.some((m) => m.name === p.module && m.active));
}

/** Whether the user may list a resource; undefined while that is not known. */
export type CanList = (group: string, resource: string) => boolean | undefined;

function listChecks(discovery: Discovery | undefined): AccessCheck[] {
  if (!discovery) return [];
  const served = [
    ...knownKinds().flatMap((k) => findResource(discovery, k.group, k.kind) ?? []),
    ...customKinds(discovery),
  ];
  return served.map((r) => ({ verb: 'list', group: r.group, resource: r.resource }));
}

/** Asks which of the kinds the cluster serves the user may list. */
export function useCanList(cluster: string, discovery: Discovery | undefined): CanList {
  const checks = listChecks(discovery);
  const access = useAccess(cluster, checks);
  return (group, resource) => {
    const i = checks.findIndex((c) => c.group === group && c.resource === resource);
    return i < 0 ? undefined : access.data?.[i]?.allowed;
  };
}
