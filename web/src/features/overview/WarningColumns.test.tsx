import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../test/render';
import { WarningColumns } from './WarningColumns';

vi.mock('@mantine/hooks', async (original) => ({
  ...(await original<typeof import('@mantine/hooks')>()),
  useElementSize: () => ({ ref: () => undefined, width: 386, height: 150 }),
}));
const now = Date.parse('2026-12-27T10:02:00Z');
const warning = (reason: string, minutes: number, type = 'Warning') => ({
  type,
  reason,
  deprecatedLastTimestamp: new Date(now - minutes * 60_000).toISOString(),
});
const key = () => screen.getAllByRole('listitem').map((l) => l.textContent);

describe('WarningColumns', () => {
  it('counts the warnings of the last hour by reason, the most frequent first', () => {
    render(
      <WarningColumns
        now={now}
        events={[
          warning('BackOff', 1),
          warning('Failed', 1),
          warning('BackOff', 30),
          warning('BackOff', 61 * 24),
          warning('Started', 1, 'Normal'),
        ]}
      />,
    );
    expect(key()).toEqual(['BackOff 2', 'Failed 1']);
    const chart = screen.getByRole('img', { name: 'Warnings per five minutes' });
    const columns = chart.querySelectorAll('g[opacity]');
    expect(columns).toHaveLength(12);
    fireEvent.pointerEnter(columns[11] as Element);
    const tip = document.querySelector('.chart-tip') as HTMLElement;
    expect(
      within(tip)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(['BackOff1', 'Failed1']);
    fireEvent.pointerEnter(columns[0] as Element);
    expect(document.querySelector('.chart-tip')).toBeNull();
    fireEvent.pointerLeave(chart);
  });

  it('adds up the rarest reasons when there are more than colours', () => {
    const events = Array.from({ length: 10 }, (_, i) =>
      Array.from({ length: 10 - i }, () => warning(`R${i}`, 5)),
    ).flat();
    render(<WarningColumns now={now} events={events} />);
    expect(key()).toEqual(['R0 10', 'R1 9', 'R2 8', 'R3 7', 'R4 6', 'R5 5', 'R6 4', 'Others 6']);
  });

  it('says so when there was none', () => {
    render(<WarningColumns now={now} events={[warning('Old', 90)]} />);
    expect(screen.getByText('No warnings in the last hour.')).toBeInTheDocument();
  });
});
