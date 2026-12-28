import { dockStore } from '../../state/dock';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { layoutStore, LAYOUT_DEFAULTS } from '../../state/layout';
import { renderApp } from '../../test/render';
import { Layout } from './Layout';

describe('Layout', () => {
  beforeEach(() => {
    layoutStore.setState(LAYOUT_DEFAULTS);
    dockStore.setState({ tabs: [], active: null, jobs: true });
  });

  it('exposes its areas as landmarks', () => {
    renderApp(
      <Layout header="top" clusterRail="rail" resourceNav="nav" drawer="drawer" dock="dock">
        content
      </Layout>,
    );
    expect(screen.getByRole('banner')).toHaveTextContent('top');
    expect(screen.getByRole('navigation', { name: 'Clusters' })).toHaveTextContent('rail');
    expect(screen.getByRole('navigation', { name: 'Resources' })).toHaveTextContent('nav');
    expect(screen.getByRole('main')).toHaveTextContent('content');
    expect(screen.getByRole('complementary', { name: 'Details' })).toHaveTextContent('drawer');
    expect(screen.getByRole('region', { name: 'Dock' })).toHaveTextContent('dock');
  });

  it('leaves out the areas that have nothing to show', () => {
    renderApp(<Layout>content</Layout>);
    expect(screen.getByRole('main')).toHaveTextContent('content');
    expect(screen.queryByRole('navigation', { name: 'Resources' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Dock' })).toBeNull();
  });

  it('hides the resource sidebar when the user hid it', () => {
    layoutStore.getState().change({ sidebarHidden: true });
    renderApp(<Layout resourceNav="nav">content</Layout>);
    expect(screen.queryByRole('navigation', { name: 'Resources' })).toBeNull();
  });

  it('resizes the drawer and the dock with the keyboard and saves the sizes', async () => {
    layoutStore.getState().change({ drawerWidth: 600, dockHeight: 300 });
    renderApp(
      <Layout drawer="drawer" dock="dock">
        content
      </Layout>,
    );
    screen.getByRole('separator', { name: 'Resize the details' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(layoutStore.getState().drawerWidth).toBe(610);
    screen.getByRole('separator', { name: 'Resize the dock' }).focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(layoutStore.getState().dockHeight).toBe(310);
  });

  it('a collapsed dock keeps its height for later and cannot be resized', () => {
    layoutStore.getState().change({ dockHeight: 300, dockCollapsed: true });
    renderApp(<Layout dock="dock">content</Layout>);
    expect(screen.queryByRole('separator', { name: 'Resize the dock' })).toBeNull();
    expect(layoutStore.getState().dockHeight).toBe(300);
  });
});
