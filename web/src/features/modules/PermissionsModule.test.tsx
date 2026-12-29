import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { lists } from '../../test/liveLists';
import { createClient } from '../../api/client';
import { jsonResponse, renderApp } from '../../test/render';
import { ModulePage } from './ModulePage';

vi.mock('../../state/useLive', () => import('../../test/liveLists'));

it('the permissions module shows the ServiceAccounts, and no lists: it claims no kinds', async () => {
  lists.serviceaccounts = [{ metadata: { name: 'robot', namespace: 'shop' } }];
  const modules = [{ name: 'permissions', active: true, kinds: [] }];
  renderApp(
    <Routes>
      <Route path="/c/:cluster/modules/:name" element={<ModulePage cluster="c" />} />
    </Routes>,
    {
      route: '/c/c/modules/permissions',
      client: createClient({ fetch: vi.fn(() => Promise.resolve(jsonResponse({ modules, items: [] }))) }),
    },
  );
  expect(await screen.findByRole('heading', { level: 1, name: 'Permissions' })).toBeInTheDocument();
  const accounts = await screen.findByRole('table', { name: 'ServiceAccounts' });
  expect(within(accounts).getByRole('link', { name: 'robot' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Lists' })).toBeNull();
});
