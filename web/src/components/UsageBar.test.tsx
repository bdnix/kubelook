import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { render } from '../test/render';
import { UsageBar } from './UsageBar';

describe('UsageBar', () => {
  it('is a meter with the percentage as text', () => {
    render(<UsageBar label="CPU" used={500} total={2000} format={(n) => `${n}m`} />);
    const meter = screen.getByRole('meter', { name: 'CPU' });
    expect(meter).toHaveAttribute('aria-valuenow', '25');
    expect(meter).toHaveAttribute('aria-valuemin', '0');
    expect(meter).toHaveAttribute('aria-valuemax', '100');
    expect(screen.getByText('500m of 2000m (25%)')).toBeInTheDocument();
  });

  it('caps at 100 and copes with nothing allocatable', () => {
    render(<UsageBar label="Memory" used={300} total={200} format={String} />);
    expect(screen.getByRole('meter', { name: 'Memory' })).toHaveAttribute('aria-valuenow', '100');
    render(<UsageBar label="Pods" used={1} total={0} format={String} />);
    expect(screen.getByRole('meter', { name: 'Pods' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText('1 (allocatable unknown)')).toBeInTheDocument();
  });
});

describe('UsageBar, compact', () => {
  it('shows only the percentage, for a table cell', () => {
    render(<UsageBar label="CPU of orders-7d4f9" used={34} total={100} format={String} compact />);
    expect(screen.getByRole('meter', { name: 'CPU of orders-7d4f9' })).toHaveAttribute('aria-valuenow', '34');
    expect(screen.getByText('34%')).toBeInTheDocument();
    expect(screen.queryByText(/of 100/)).toBeNull();
  });
});
