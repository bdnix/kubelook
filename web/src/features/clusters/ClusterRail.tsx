import { useId } from 'react';
import { Link } from 'react-router';
import { clusterPath } from '../../lib/paths';
import { allowedChoice, clusterRoleStore, useChosenRoles } from '../../state/clusterRole';
import { VAULT_DOWN } from '../shell/Banners';
import type { ClusterEntry, ClusterState, Source } from './useClusters';

const STATE_LABELS: Record<ClusterState, string> = {
  open: 'connected',
  disconnected: 'disconnected',
  closed: 'not opened',
};

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section role="group" aria-labelledby={id} className="rail-group">
      <h2 id={id}>{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

/** The cluster rail: favourites first, then one group per credential source. */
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
  const favouriteSet = new Set(favourites);

  const row = (c: ClusterEntry, vault: boolean) => (
    <li key={c.id}>
      <span role="img" aria-label={STATE_LABELS[c.state]} className={`dot dot-${c.state}`} />
      {vault && vaultUnreachable && c.state === 'closed' ? (
        <button type="button" disabled title={VAULT_DOWN} aria-label={`Open ${c.name}. ${VAULT_DOWN}`}>
          {c.name}
        </button>
      ) : (
        <Link to={clusterPath(c.id)}>{c.name}</Link>
      )}
      {onToggleFavourite && (
        <button
          type="button"
          aria-pressed={favouriteSet.has(c.id)}
          aria-label={
            favouriteSet.has(c.id) ? `Remove ${c.name} from favourites` : `Add ${c.name} to favourites`
          }
          onClick={() => onToggleFavourite(c.id, !favouriteSet.has(c.id))}
        >
          {favouriteSet.has(c.id) ? '★' : '☆'}
        </button>
      )}
      {vault && c.roles && c.roles.length > 1 && (
        <select
          aria-label={`Role for ${c.name}`}
          // An open cluster keeps the role it was opened with.
          disabled={c.state === 'open'}
          title={c.state === 'open' ? 'The role is chosen when the cluster is opened.' : undefined}
          value={(c.state === 'open' ? undefined : allowedChoice(chosen, c)) ?? c.selectedRole ?? c.roles[0]}
          onChange={(e) => clusterRoleStore.getState().choose(c.id, e.target.value)}
        >
          {c.roles.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
      )}
    </li>
  );

  const pinned = sources.flatMap((s) =>
    s.clusters.filter((c) => favouriteSet.has(c.id)).map((c) => row(c, s.type === 'vault')),
  );
  if (sources.length === 0) return <p>No clusters yet.</p>;

  return (
    <>
      {pinned.length > 0 && <Group title="Favourites">{pinned}</Group>}
      {sources.map((s) => (
        <Group key={`${s.type}:${s.label}`} title={s.label}>
          {s.clusters.filter((c) => !favouriteSet.has(c.id)).map((c) => row(c, s.type === 'vault'))}
        </Group>
      ))}
    </>
  );
}
