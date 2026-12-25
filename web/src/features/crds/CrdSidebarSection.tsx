import type { DiscoveryResource } from '../../api/discovery';
import { clusterPath } from '../../lib/paths';
import { NavItem } from '../shell/NavItem';

/** The kinds of the Custom Resources section, under one heading per API group (the kinds arrive sorted). */
export function CrdSidebarSection({ cluster, kinds }: { cluster: string; kinds: DiscoveryResource[] }) {
  const groups = [...new Set(kinds.map((k) => k.group))];
  return (
    <>
      {groups.map((group) => (
        <div key={group} role="group" aria-label={group}>
          <h3 title={group}>{group}</h3>
          <ul className="nav-list">
            {kinds
              .filter((k) => k.group === group)
              .map((k) => (
                <NavItem key={k.kind} to={`${clusterPath(cluster)}/${group}/${k.kind}`}>
                  {k.kind}
                </NavItem>
              ))}
          </ul>
        </div>
      ))}
    </>
  );
}
