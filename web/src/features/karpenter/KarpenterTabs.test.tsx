import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asked, lists, resetLists } from '../../test/liveLists';
import { createClient } from '../../api/client';
import { jsonResponse, renderApp } from '../../test/render';
import { KarpenterPage } from './KarpenterPage';

vi.mock('../../state/useLive', () => import('../../test/liveLists'));
vi.mock('../../lib/clock', () => ({ useNow: () => Date.parse('2026-12-29T10:00:00Z') }));

beforeEach(resetLists);

describe('KarpenterPage', () => {
  it('reads the events only when their tab is open, and shows them there', async () => {
    const about = { apiVersion: 'karpenter.sh/v1', kind: 'NodeClaim', name: 'c1' };
    // one without any time: it goes last instead of upsetting the order
    lists.events = [
      { metadata: { name: 'timeless' }, reason: 'Timeless', regarding: about },
      { metadata: { name: 'old' }, reason: 'Old', eventTime: '2026-12-29T08:00:00Z', regarding: about },
      { metadata: { name: 'new' }, reason: 'New', eventTime: '2026-12-29T09:00:00Z', regarding: about },
    ];
    const discovery = { serverVersion: 'v1.37.0', resources: [] };
    renderApp(<KarpenterPage cluster="c" />, {
      client: createClient({ fetch: vi.fn(() => Promise.resolve(jsonResponse(discovery))) }),
    });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Topology', 'Events']);
    expect(asked.map((k) => k.resource)).not.toContain('events');

    await userEvent.click(screen.getByRole('tab', { name: 'Events' }));
    expect(asked.map((k) => k.resource)).toContain('events');
    const rows = within(screen.getByRole('table', { name: 'Events' }))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[1]?.textContent)).toEqual([
      'New',
      'Old',
      'Timeless',
    ]);

    await userEvent.click(screen.getByRole('tab', { name: 'Topology' }));
    expect(screen.queryByRole('table', { name: 'Events' })).toBeNull();
    expect(screen.getByText('There are no nodes to show.')).toBeInTheDocument();
  });
});
