import { useDock } from '../../state/dock';
import { isCollapsed } from '../dock/Dock';
import { AppShell, useAppShellResize } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useLayout } from '../../state/layout';
import './layout.css';

export interface LayoutProps {
  header?: ReactNode;
  clusterRail?: ReactNode;
  resourceNav?: ReactNode;
  /** Messages that stay in view above the page while it scrolls. */
  banners?: ReactNode;
  drawer?: ReactNode;
  dock?: ReactNode;
  children: ReactNode;
}

const HEADER = 52;
const RAIL = 208;
const RAIL_COLLAPSED = 60;
const SIDEBAR = 224;
const DRAWER = 620;
const DOCK = 280;
/** The dock's bar and its border: what is left of a collapsed dock. */
const DOCK_BAR = 37;

// Outside the component: Mantine compares them by identity.
const drawerLimits = { min: 400, max: 1100, label: 'Resize the details' };
const dockLimits = { min: 120, max: 640, label: 'Resize the dock' };

/**
 * The frame every view sits in: the top bar, the cluster rail, the resource sidebar, the page, the details drawer
 * over the page's right side, and the dock along the bottom. An area without content is left out.
 */
export function Layout({ header, clusterRail, resourceNav, banners, drawer, dock, children }: LayoutProps) {
  const {
    railCollapsed,
    sidebarHidden,
    drawerWidth,
    dockHeight,
    dockCollapsed: collapsed,
    change,
  } = useLayout();
  const { tabs, jobs } = useDock();
  const dockCollapsed = isCollapsed(collapsed, tabs.length, jobs);
  const [initialSizes] = useState(() => ({
    ...(drawerWidth !== undefined && { aside: drawerWidth }),
    ...(dockHeight !== undefined && { footer: dockHeight }),
  }));
  const resize = useAppShellResize({
    ...(drawer ? { aside: drawerLimits } : {}),
    ...(dock && !dockCollapsed ? { footer: dockLimits } : {}),
    initialSizes,
  });
  const { aside, footer } = resize.sizes;
  useEffect(() => {
    if (aside !== drawerWidth || footer !== dockHeight) change({ drawerWidth: aside, dockHeight: footer });
  }, [aside, footer, drawerWidth, dockHeight, change]);

  const sidebar = resourceNav && !sidebarHidden;
  const rail = railCollapsed ? RAIL_COLLAPSED : RAIL;
  return (
    <AppShell
      className="shell"
      header={{ height: HEADER, collapsed: !header }}
      navbar={{ width: rail + (sidebar ? SIDEBAR : 0), breakpoint: 0 }}
      {...(drawer ? { aside: { width: DRAWER, breakpoint: 0 } } : {})}
      {...(dock ? { footer: { height: dockCollapsed ? DOCK_BAR : DOCK } } : {})}
      resize={resize}
      transitionDuration={0}
    >
      {header && <AppShell.Header>{header}</AppShell.Header>}
      {/* Two landmarks share the space Mantine gives one. */}
      <AppShell.Navbar role="none" className="shell-navs">
        <nav aria-label="Clusters" className="shell-rail" style={{ width: rail }}>
          {clusterRail}
        </nav>
        {sidebar && (
          <nav aria-label="Resources" className="shell-sidebar">
            {resourceNav}
          </nav>
        )}
      </AppShell.Navbar>
      <AppShell.Main className="shell-main">
        {banners && <div className="shell-banners">{banners}</div>}
        <div className="shell-page">{children}</div>
      </AppShell.Main>
      {drawer && (
        <AppShell.Aside aria-label="Details" className="shell-drawer">
          <div className="shell-drawer-body">{drawer}</div>
        </AppShell.Aside>
      )}
      {dock && (
        <AppShell.Footer role="region" aria-label="Dock">
          {dock}
        </AppShell.Footer>
      )}
    </AppShell>
  );
}
