import { Menu, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown, IconChevronRight, IconShieldLock } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../api/context';
import { toast } from '../../components/Toasts';
import { useRetryLive } from '../../state/useLive';
import { useClusters, type ClusterEntry } from './useClusters';
import { usePopup } from '../../lib/usePopup';
import { allowedChoice, clusterRoleStore, useChosenRoles } from '../../state/clusterRole';
import { IconBadge } from '../../components/Dashboard';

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

/**
 * Asked the first time a cluster with several roles is opened. One click picks the role and opens the cluster; the
 * server remembers the role for good. Asked again only when the cluster does not open with it.
 */
export function ChooseRole({ cluster }: { cluster: ClusterEntry }) {
  const queries = useQueryClient();
  const chosen = useChosenRoles()[cluster.id];
  const choose = (role: string) => {
    clusterRoleStore.getState().choose(cluster.id, role);
    // Another role is another request; the same one again has to be told to try again.
    if (role === chosen) void queries.resetQueries({ queryKey: ['open', cluster.id] });
  };
  return (
    <section className="dash-ask" aria-labelledby="ask-role">
      <IconBadge icon={IconShieldLock} colour="var(--series-1)" size={44} />
      <h1 id="ask-role">{`Open ${cluster.name} as`}</h1>
      <p>
        Your role decides what you can see and change. Kubelook remembers it. You can switch later in the top
        bar.
      </p>
      <ul>
        {cluster.roles?.map((role, i) => (
          <li key={role}>
            <UnstyledButton data-autofocus={i === 0 || undefined} onClick={() => choose(role)}>
              <span className="dash-grow">{role}</span>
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
  const retry = useRetryLive();
  const text = `${cluster.name} · ${role}`;
  const roles = cluster.roles ?? [];
  if (roles.length < 2) return <span className="dash-role">{text}</span>;
  const change = async (to: string) => {
    try {
      await api.post(`/clusters/${encodeURIComponent(cluster.id)}/open`, { role: to });
    } catch (e) {
      toast({
        kind: 'error',
        title: `${cluster.name} stays open as ${role}`,
        message: e instanceof Error ? e.message : undefined,
      });
      return;
    }
    clusterRoleStore.getState().choose(cluster.id, to);
    // The server lists the open watches again by itself. What the old role was refused has no watch: ask again.
    retry(cluster.id);
    await queries.invalidateQueries();
  };
  return (
    <Menu {...popup} position="bottom-end" width={220} shadow="md">
      <Menu.Target>
        <UnstyledButton className="dash-role" aria-label={`Role: ${text}`}>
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
