import { Menu, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown, IconChevronRight, IconShieldLock } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../api/context';
import type { ClusterEntry } from '../../features/clusters/useClusters';
import { useClusters } from '../../features/clusters/useClusters';
import { usePopup } from '../../lib/usePopup';
import { allowedChoice, clusterRoleStore, useChosenRoles } from '../../state/clusterRole';
import { Badge } from './parts';

/** The cluster, when it can be opened with several roles and none is chosen yet: nothing of it may load before. */
export function useUndecided(id: string | undefined): ClusterEntry | undefined {
  const clusters = useClusters();
  const chosen = useChosenRoles();
  const cluster = clusters.data?.flatMap((s) => s.clusters).find((c) => c.id === id);
  if (!cluster || cluster.state === 'open' || cluster.selectedRole !== undefined) return undefined;
  return (cluster.roles?.length ?? 0) > 1 && !allowedChoice(chosen, cluster) ? cluster : undefined;
}

/** Whether nothing of the cluster may be read yet: its role is not chosen, or it is not open with that role yet. */
export function useNotYet(id: string | undefined): boolean {
  const cluster = useClusters()
    .data?.flatMap((s) => s.clusters)
    .find((c) => c.id === id);
  return cluster !== undefined && (cluster.roles?.length ?? 0) > 1 && cluster.state !== 'open';
}

/** Asked once, when a cluster with several roles is opened. One click picks the role and opens the cluster. */
export function ChooseRole({ cluster }: { cluster: ClusterEntry }) {
  return (
    <section className="nx-ask" aria-labelledby="ask-role">
      <Badge icon={IconShieldLock} colour="var(--series-1)" size={44} />
      <h1 id="ask-role">{`Open ${cluster.name} as`}</h1>
      <p>Your role decides what you can see and change. You can switch later in the top bar.</p>
      <ul>
        {cluster.roles?.map((role, i) => (
          <li key={role}>
            <UnstyledButton
              data-autofocus={i === 0 || undefined}
              onClick={() => clusterRoleStore.getState().choose(cluster.id, role)}
            >
              <span className="nx-grow">{role}</span>
              <IconChevronRight size={16} aria-hidden />
            </UnstyledButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The cluster and the role in use, in the top bar; with several roles it is a menu to switch. */
export function RoleMenu({ cluster, role }: { cluster: ClusterEntry; role: string }) {
  const api = useApi();
  const queries = useQueryClient();
  const popup = usePopup();
  const text = `${cluster.name} · ${role}`;
  const roles = cluster.roles ?? [];
  if (roles.length < 2) return <span className="nx-role">{text}</span>;
  const change = async (to: string) => {
    await api.post(`/clusters/${encodeURIComponent(cluster.id)}/open`, { role: to });
    clusterRoleStore.getState().choose(cluster.id, to);
    await queries.invalidateQueries();
  };
  return (
    <Menu {...popup} position="bottom-end" width={220} shadow="md">
      <Menu.Target>
        <UnstyledButton className="nx-role" aria-label={`Role: ${text}`}>
          <IconShieldLock size={15} stroke={1.75} aria-hidden />
          {text}
          <IconChevronDown size={14} aria-hidden />
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{`Your role on ${cluster.name}`}</Menu.Label>
        {roles.map((r) => (
          <Menu.Item
            key={r}
            aria-current={r === role || undefined}
            rightSection={r === role && <IconCheck size={15} aria-hidden />}
            onClick={() => r !== role && void change(r)}
          >
            {r}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
