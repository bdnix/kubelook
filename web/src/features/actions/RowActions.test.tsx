import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '../../api/client';
import { dockStore } from '../../state/dock';
import { jsonResponse, renderApp } from '../../test/render';
import { RowActions } from './RowActions';

const pod = {
  metadata: { name: 'web-1', namespace: 'ns' },
  spec: { containers: [{ name: 'app' }] },
};

function mount(props: Partial<React.ComponentProps<typeof RowActions>> = {}) {
  const fetch = vi.fn((_url: string, init?: RequestInit) => {
    const { checks } = JSON.parse(String(init?.body)) as { checks: unknown[] };
    return Promise.resolve(jsonResponse({ results: checks.map(() => ({ allowed: true })) }));
  });
  const onEdit = vi.fn();
  renderApp(
    <RowActions
      cluster="v:prod"
      object={pod}
      group=""
      version="v1"
      resource="pods"
      kind="Pod"
      actions={['delete', 'rollback']}
      onEdit={onEdit}
      {...props}
    />,
    { client: createClient({ fetch }) },
  );
  return { fetch, onEdit };
}

const open = () => userEvent.click(screen.getByRole('button', { name: 'Actions for web-1' }));

describe('RowActions', () => {
  beforeEach(() => dockStore.setState({ tabs: [], active: null }));

  it('asks for the permissions only when the menu is opened', async () => {
    const { fetch } = mount();
    expect(fetch).not.toHaveBeenCalled();
    await open();
    expect(await screen.findByRole('menuitem', { name: /Delete/ })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalled();
    expect(screen.queryByRole('menuitem', { name: /Roll back/ })).toBeNull();
  });

  it('opens the logs of a pod in the dock', async () => {
    mount();
    await open();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'View logs' }));
    expect(dockStore.getState().tabs).toHaveLength(1);
  });

  it('opens the YAML; a kind without actions still has the menu, and only pods have logs', async () => {
    const { onEdit } = mount({ kind: 'ConfigMap', resource: 'configmaps', actions: [] });
    await open();
    expect(screen.queryByRole('menuitem', { name: 'View logs' })).toBeNull();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open YAML' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('copies the name', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'Actions for web-1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy name' }));
    expect(await navigator.clipboard.readText()).toBe('web-1');
  });
});
