import { Tooltip, VisuallyHidden } from '@mantine/core';
import {
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconStar,
  IconStarFilled,
} from '@tabler/icons-react';
import { useId, type ReactNode } from 'react';
import { Link, useMatch } from 'react-router';
import { IconButton } from '../../components/Button';
import { Select } from '../../components/Select';
import { clusterPath } from '../../lib/paths';
import { allowedChoice, clusterRoleStore, useChosenRoles } from '../../state/clusterRole';
import { useLayout } from '../../state/layout';
import { VAULT_DOWN } from '../shell/Banners';
import './rail.css';
import type { ClusterEntry, ClusterState, Source } from './useClusters';

const STATE_LABELS: Record<ClusterState, string> = {
  open: 'connected',
  disconnected: 'disconnected',
  closed: 'not opened',
};

/** Two letters for a cluster: of its first two words (`edge-eu` is EE), or the first two of a single word. */
function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '');
  const [first = name, second] = words;
  return (second ? `${first.charAt(0)}${second.charAt(0)}` : first.slice(0, 2)).toUpperCase();
}

function Group({ title, collapsed, children }: { title: string; collapsed: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section role="group" aria-labelledby={id} className="nav-section">
      {collapsed ? (
        <VisuallyHidden component="h2" id={id}>
          {title}
        </VisuallyHidden>
      ) : (
        <h2 id={id} title={title}>
          {title}
        </h2>
      )}
      <ul className="nav-list">{children}</ul>
    </section>
  );
}

/** The cluster rail: favourites first, then one group per credential source. Collapsed, it shows initials. */
export function ClusterRail({
  sources,
  favourites,
  onToggleFavourite,
  vaultUnreachable = false,
}: {
  sources: Source[];
  favourites: string[];
  /** Adds or removes a favourite; without it no star buttons are shown. */
  onToggleFavourite?: (id: string, favourite: boolean) => void;
  /** Closed Vault clusters cannot be opened while Vault is down. */
  vaultUnreachable?: boolean;
}) {
  const chosen = useChosenRoles();
  const { railCollapsed: collapsed, change } = useLayout();
  const current = useMatch('/c/:cluster/*')?.params['cluster'];
  const favouriteSet = new Set(favourites);

  const row = (c: ClusterEntry, vault: boolean) => {
    const label = collapsed ? initials(c.name) : <span>{c.name}</span>;
    const favourite = favouriteSet.has(c.id);
    return (
      <li key={c.id} className="rail-row">
        {vault && vaultUnreachable && c.state === 'closed' ? (
          <button
            type="button"
            className="rail-link nav-item"
            disabled
            title={VAULT_DOWN}
            aria-label={`Open ${c.name}. ${VAULT_DOWN}`}
          >
            {label}
          </button>
        ) : (
          <Tooltip label={`${c.name} · ${STATE_LABELS[c.state]}`} position="right" openDelay={300}>
            <Link
              to={clusterPath(c.id)}
              className="rail-link nav-item"
              aria-label={collapsed ? c.name : undefined}
              aria-current={c.id === current ? 'true' : undefined}
            >
              {label}
            </Link>
          </Tooltip>
        )}
        <span role="img" aria-label={STATE_LABELS[c.state]} className={`dot dot-${c.state}`} />
        {!collapsed && onToggleFavourite && (
          <IconButton
            aria-pressed={favourite}
            className="rail-star"
            label={favourite ? `Remove ${c.name} from favourites` : `Add ${c.name} to favourites`}
            icon={favourite ? <IconStarFilled size={14} /> : <IconStar size={14} />}
            onClick={() => onToggleFavourite(c.id, !favourite)}
          />
        )}
        {!collapsed && vault && c.roles && c.roles.length > 1 && (
          // An open cluster keeps the role it was opened with.
          <div className="rail-role">
            <Select
              label={`Role for ${c.name}`}
              hideLabel
              size="xs"
              disabled={c.state === 'open'}
              title={c.state === 'open' ? 'The role is chosen when the cluster is opened.' : undefined}
              value={
                (c.state === 'open' ? undefined : allowedChoice(chosen, c)) ??
                c.selectedRole ??
                c.roles[0] ??
                ''
              }
              options={c.roles}
              onChange={(role) => clusterRoleStore.getState().choose(c.id, role)}
            />
          </div>
        )}
      </li>
    );
  };

  const pinned = sources.flatMap((s) =>
    s.clusters.filter((c) => favouriteSet.has(c.id)).map((c) => row(c, s.type === 'vault')),
  );
  // A source whose clusters are all favourites has nothing left to list, unless it never had any.
  const rest = sources
    .map((s) => ({ ...s, others: s.clusters.filter((c) => !favouriteSet.has(c.id)) }))
    .filter((s) => s.others.length > 0 || s.clusters.length === 0);
  return (
    <div className="rail" data-collapsed={collapsed || undefined}>
      <div className="rail-groups">
        {sources.length === 0 && !collapsed && <p className="rail-none">No clusters yet.</p>}
        {pinned.length > 0 && (
          <Group title="Favourites" collapsed={collapsed}>
            {pinned}
          </Group>
        )}
        {rest.map((s) => (
          <Group key={`${s.type}:${s.label}`} title={s.label} collapsed={collapsed}>
            {s.others.map((c) => row(c, s.type === 'vault'))}
          </Group>
        ))}
      </div>
      <div className="rail-foot">
        <IconButton
          label={collapsed ? 'Expand the cluster list' : 'Collapse the cluster list'}
          icon={
            collapsed ? (
              <IconLayoutSidebarLeftExpand size={18} />
            ) : (
              <IconLayoutSidebarLeftCollapse size={18} />
            )
          }
          onClick={() => change({ railCollapsed: !collapsed })}
        />
      </div>
    </div>
  );
}
