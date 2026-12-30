import { Mark, Word } from '../../components/Brand';
import { RoleMenu, useNotYet } from '../clusters/Roles';
import { useShortcutHelp } from '../../state/shortcutHelp';
import { Avatar, Menu, Text, UnstyledButton } from '@mantine/core';
import {
  IconKeyboard,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconSettings,
} from '@tabler/icons-react';
import { Link, useLocation } from 'react-router';
import { findResource, useDiscovery } from '../../api/discovery';
import { IconButton } from '../../components/Button';
import { clusterPath } from '../../lib/paths';
import { usePopup } from '../../lib/usePopup';
import { useLayout } from '../../state/layout';
import { useClusters, type ClusterEntry } from '../clusters/useClusters';
import { NamespaceFilter } from '../namespaces/NamespaceFilter';
import { CommandPalette } from '../palette/CommandPalette';
import { currentPage, type CurrentPage } from './currentPage';
import { useSignOut } from './useSignOut';

interface User {
  name: string;
  email: string;
}

/** The way back: the clusters, the cluster, its page and the object open over it. The last one is the page in view. */
function Breadcrumbs({ page, cluster }: { page: CurrentPage; cluster: ClusterEntry | undefined }) {
  const steps = [{ title: 'Clusters', to: '/' }];
  if (page.cluster !== undefined)
    steps.push({ title: cluster?.name ?? page.cluster, to: clusterPath(page.cluster) });
  if (page.title && page.to) steps.push({ title: page.title, to: page.to });
  if (page.object) steps.push({ title: page.object, to: '' });
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      <ol>
        {steps.map((s, i) => (
          <li key={`${i}:${s.to}`} title={s.title}>
            {i === steps.length - 1 ? (
              <span aria-current="page">{s.title}</span>
            ) : (
              <Link to={s.to}>{s.title}</Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The namespace filter, on the pages it narrows: lists of namespaced kinds and the resource map. */
function PageNamespaces({ page, open }: { page: CurrentPage; open: boolean }) {
  const { cluster = '', list, map } = page;
  const discovery = useDiscovery(cluster, open && list !== undefined);
  const namespaced =
    list && discovery.data ? findResource(discovery.data, list.group, list.kind)?.namespaced : map;
  return open && namespaced ? <NamespaceFilter key={cluster} cluster={cluster} /> : null;
}

function roleOf(cluster: ClusterEntry | undefined): string | undefined {
  if (cluster?.state !== 'open') return undefined;
  return cluster.selectedRole ?? (cluster.roles?.length === 1 ? cluster.roles[0] : undefined);
}

function UserMenu({ user, local }: { user: User; local: boolean }) {
  const signOut = useSignOut();
  const popup = usePopup();
  const showShortcuts = useShortcutHelp((s) => s.show);
  const name = user.name || user.email;
  return (
    <Menu {...popup} position="bottom-end" width={220} shadow="md">
      <Menu.Target>
        <UnstyledButton aria-label={`Account: ${name}`} style={{ borderRadius: 'var(--mantine-radius-xl)' }}>
          <Avatar size={30} radius="xl" color="primary">
            {name.charAt(0).toUpperCase()}
          </Avatar>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          <Text size="sm" fw={500} c="var(--mantine-color-text)" truncate>
            {name}
          </Text>
          {user.email && user.email !== name && (
            <Text size="xs" truncate>
              {user.email}
            </Text>
          )}
        </Menu.Label>
        <Menu.Divider />
        <Menu.Item component={Link} to="/settings" leftSection={<IconSettings size={14} />}>
          Settings
        </Menu.Item>
        <Menu.Item leftSection={<IconKeyboard size={14} />} onClick={() => showShortcuts(true)}>
          Keyboard shortcuts
        </Menu.Item>
        {!local && (
          <Menu.Item leftSection={<IconLogout size={14} />} onClick={() => void signOut()}>
            Sign out
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

/** The bar along the top: where the user is, the namespaces in view, the palette and the account. */
export function TopBar({ user, local = false }: { user: User; local?: boolean }) {
  const page = currentPage(useLocation().pathname);
  const clusters = useClusters();
  const cluster = clusters.data?.flatMap((s) => s.clusters).find((c) => c.id === page.cluster);
  const { sidebarHidden, change } = useLayout();
  const role = roleOf(cluster);
  const waiting = useNotYet(page.cluster);
  return (
    <div className="topbar">
      {page.cluster !== undefined && !waiting && (
        <IconButton
          label={sidebarHidden ? 'Show the resource list' : 'Hide the resource list'}
          icon={
            sidebarHidden ? (
              <IconLayoutSidebarLeftExpand size={18} />
            ) : (
              <IconLayoutSidebarLeftCollapse size={18} />
            )
          }
          onClick={() => change({ sidebarHidden: !sidebarHidden })}
        />
      )}
      <Link to="/" className="shell-logo" aria-label="Kubelook">
        <Mark size={30} />
        <Word height={19} />
      </Link>
      <Breadcrumbs page={waiting ? { cluster: page.cluster } : page} cluster={cluster} />
      <div className="topbar-end">
        <PageNamespaces page={page} open={cluster?.state === 'open'} />
        <CommandPalette />
        {cluster && role && <RoleMenu cluster={cluster} role={role} />}
        <UserMenu user={user} local={local} />
      </div>
    </div>
  );
}
