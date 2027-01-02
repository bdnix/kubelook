import type { ReactNode } from 'react';
import { render } from '../../test/render';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dockStore, logTab, shellTab } from '../../state/dock';
import { layoutStore, LAYOUT_DEFAULTS } from '../../state/layout';
import { FakeWebSocket } from '../../test/FakeWebSocket';
import { SocketContext } from '../../ws/context';
import { createSocket, type WebSocketCtor } from '../../ws/socket';
import { Layout } from '../shell/Layout';
import { Dock } from './Dock';

function mount(jobs?: ReactNode) {
  FakeWebSocket.reset();
  const socket = createSocket({
    url: 'ws://x/api/v1/ws',
    WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    idleMs: () => 0,
    visibility: { isHidden: () => false, subscribe: () => () => undefined },
  });
  return render(
    <SocketContext.Provider value={socket}>
      <Layout dock={<Dock liveBufferLines={100} jobs={jobs} jobsSummary="1 running" />}>
        <p>main</p>
      </Layout>
    </SocketContext.Provider>,
  );
}

const tab = (pod: string) => logTab({ cluster: 'v:prod', namespace: 'ns', pod, containers: ['app'] });

describe('Dock', () => {
  beforeEach(() => {
    dockStore.setState({ tabs: [], active: null, jobs: false });
    layoutStore.setState(LAYOUT_DEFAULTS);
  });

  it('shows no tabs without open items', () => {
    mount();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('shows the jobs only when asked, and a tab takes their place', async () => {
    mount(<p>the jobs</p>);
    const button = screen.getByRole('button', { name: 'Jobs 1 running' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('the jobs')).not.toBeVisible();
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('the jobs')).toBeVisible();
    act(() => dockStore.getState().open(tab('web-1')));
    expect(screen.getByText('the jobs')).not.toBeVisible();
    await userEvent.click(button);
    expect(screen.getByText('the jobs')).toBeVisible();
    await userEvent.click(button);
    expect(screen.getByText('the jobs')).not.toBeVisible();
  });

  it('is a region named Dock with keyboard-reachable tabs', async () => {
    mount();
    act(() => {
      dockStore.getState().open(tab('a'));
      dockStore.getState().open(tab('b'));
    });
    const region = screen.getByRole('region', { name: 'Dock' });
    const tabs = within(region).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Logs: a', 'Logs: b']);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    await userEvent.tab();
    expect(tabs[0]).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Logs: a' })).toBeVisible();
    const panels = screen.getAllByRole('tabpanel', { hidden: true });
    expect(panels).toHaveLength(2);
    expect(panels[1]).toHaveAttribute('hidden');
  });

  it('every tab keeps its stream open; closing a tab closes its channel', async () => {
    mount();
    act(() => {
      dockStore.getState().open(tab('a'));
      dockStore.getState().open(tab('b'));
    });
    act(() => FakeWebSocket.last.serverOpen());
    const opens = FakeWebSocket.last.frames.filter((f) => f.op === 'logs.open');
    expect(opens.map((f) => (f.d as { pod: string }).pod)).toEqual(['a', 'b']);

    await userEvent.click(screen.getByRole('button', { name: 'Close Logs: a' }));
    expect(FakeWebSocket.last.frames.filter((f) => f.op === 'logs.close')).toEqual([
      { op: 'logs.close', ch: 1 },
    ]);
    expect(screen.queryByRole('tab', { name: 'Logs: a' })).toBeNull();
  });

  it('tabs survive when the component is unmounted and mounted again (the state lives in the store)', () => {
    const first = mount();
    act(() => dockStore.getState().open(tab('a')));
    first.unmount();
    mount();
    expect(screen.getByRole('tab', { name: 'Logs: a' })).toBeInTheDocument();
  });

  it('collapses to its bar while the streams keep running, and opens again with a tab', async () => {
    mount();
    act(() => dockStore.getState().open(tab('a')));
    act(() => FakeWebSocket.last.serverOpen());
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the dock' }));
    expect(screen.queryByRole('tabpanel')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Logs: a' })).toBeInTheDocument();
    expect(FakeWebSocket.last.frames.filter((f) => f.op === 'logs.close')).toEqual([]);
    await userEvent.click(screen.getByRole('tab', { name: 'Logs: a' }));
    expect(screen.getByRole('tabpanel', { name: 'Logs: a' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse the dock' })).toBeInTheDocument();
  });

  it('opening something new opens a collapsed dock', () => {
    layoutStore.getState().change({ dockCollapsed: true });
    mount();
    act(() => dockStore.getState().open(tab('a')));
    expect(screen.getByRole('tabpanel', { name: 'Logs: a' })).toBeInTheDocument();
  });

  it('starts a new shell in place of one that came from another window', async () => {
    mount();
    const shell = shellTab({ cluster: 'v:prod', namespace: 'ns', pod: 'web-1', container: 'app' }, 1);
    act(() =>
      dockStore.getState().open({ ...shell, props: { ...shell.props, moved: true } } as typeof shell),
    );
    expect(screen.getByText('A shell cannot move between windows.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Start a new shell' }));
    expect(screen.queryByText('A shell cannot move between windows.')).toBeNull();
    const { tabs } = dockStore.getState();
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.id).not.toBe(shell.id);
    expect(tabs[0]?.props).toEqual({ cluster: 'v:prod', namespace: 'ns', pod: 'web-1', container: 'app' });
  });

  it('expanding a dock without tabs shows the jobs', async () => {
    mount(<p>the jobs</p>);
    await userEvent.click(screen.getByRole('button', { name: 'Expand the dock' }));
    expect(screen.getByText('the jobs')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse the dock' }));
    expect(screen.getByText('the jobs')).not.toBeVisible();
  });

  it('moves the active tab to a window of its own', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mount();
    act(() => dockStore.getState().open(tab('a')));
    await userEvent.click(screen.getByRole('button', { name: 'Pop out' }));
    expect(open).toHaveBeenCalledTimes(1);
  });
});
